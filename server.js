const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// ---- Настройки MySQL: поменяйте под себя (XAMPP: root, пароль пустой) ----
// Можно переопределить переменными окружения (используется в GitHub Actions)
const DB_CONFIG = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || ''
};
const DB_NAME = process.env.DB_NAME || 'roombook_db';

// Демо-администратор, создаётся при первом запуске
const ADMIN_EMAIL = 'admin@roombook.kz';
const ADMIN_PASSWORD = 'admin123';

const SESSION_DAYS = 7;

let pool; // создаётся в initDb()

// ---------------- Пароли (scrypt, встроен в Node.js) ----------------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return salt + ':' + hash;
}
function checkPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'hex');
  const b = crypto.scryptSync(password, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function columnExists(conn, table, column) {
  const [rows] = await conn.query(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [DB_NAME, table, column]
  );
  return rows.length > 0;
}

// Создаёт базу, таблицы и демо-данные, если их ещё нет
async function initDb() {
  const conn = await mysql.createConnection(DB_CONFIG);
  await conn.query(`CREATE DATABASE IF NOT EXISTS ${DB_NAME} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.query(`USE ${DB_NAME}`);

  await conn.query(`CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(120) NOT NULL UNIQUE,
    phone VARCHAR(30) NOT NULL DEFAULT '',
    password_hash VARCHAR(200) NOT NULL,
    role ENUM('user','admin') NOT NULL DEFAULT 'user',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await conn.query(`CREATE TABLE IF NOT EXISTS sessions (
    token CHAR(64) PRIMARY KEY,
    user_id INT NOT NULL,
    expires_at DATETIME NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  await conn.query(`CREATE TABLE IF NOT EXISTS rooms (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE,
    building VARCHAR(80) NOT NULL,
    floor TINYINT NOT NULL DEFAULT 1,
    capacity SMALLINT NOT NULL,
    type ENUM('lecture','computer','lab','conference') NOT NULL DEFAULT 'lecture',
    equipment VARCHAR(255) NOT NULL DEFAULT ''
  )`);
  await conn.query(`CREATE TABLE IF NOT EXISTS bookings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    room_id INT NOT NULL,
    user_id INT NULL,
    booked_by VARCHAR(100) NOT NULL,
    purpose VARCHAR(200) NOT NULL,
    attendees SMALLINT NOT NULL DEFAULT 1,
    booking_date DATE NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    status ENUM('active','cancelled') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_room_date (room_id, booking_date)
  )`);

  // Миграция для старой базы (таблица bookings уже была без user_id)
  if (!(await columnExists(conn, 'bookings', 'user_id'))) {
    await conn.query('ALTER TABLE bookings ADD COLUMN user_id INT NULL AFTER room_id');
    await conn.query('ALTER TABLE bookings ADD CONSTRAINT fk_bookings_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL');
  }

  const [[{ u }]] = await conn.query('SELECT COUNT(*) AS u FROM users');
  if (u === 0) {
    await conn.query(
      'INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      ['Администратор', ADMIN_EMAIL, hashPassword(ADMIN_PASSWORD), 'admin']
    );
  }

  const [[{ c }]] = await conn.query('SELECT COUNT(*) AS c FROM rooms');
  if (c === 0) {
    await conn.query(`INSERT INTO rooms (name, building, floor, capacity, type, equipment) VALUES
      ('A-101', 'Главный корпус',  1, 120, 'lecture',    'Проектор, Микрофон, Кондиционер'),
      ('A-204', 'Главный корпус',  2,  60, 'lecture',    'Проектор, Маркерная доска'),
      ('A-310', 'Главный корпус',  3,  30, 'lecture',    'Интерактивная доска'),
      ('B-12',  'Корпус IT',       1,  25, 'computer',   '25 ПК, Проектор, Wi-Fi'),
      ('B-14',  'Корпус IT',       1,  20, 'computer',   '20 ПК, Проектор'),
      ('B-201', 'Корпус IT',       2,  16, 'lab',        'Сетевое оборудование, Стенды'),
      ('C-001', 'Конференц-центр', 1, 200, 'conference', 'Сцена, Звук, Видеосвязь, Проектор'),
      ('C-105', 'Конференц-центр', 1,  12, 'conference', 'ТВ-экран, Видеосвязь')`);
  }
  const [[{ b }]] = await conn.query('SELECT COUNT(*) AS b FROM bookings');
  if (b === 0) {
    // Немного демо-броней на прошедшие и ближайшие дни — чтобы диаграммы не были пустыми
    const demo = [
      ['A-101', 'Айгүл Нұрлановна', 'Лекция по базам данных', 90, 0, '09:00', '10:30'],
      ['B-12',  'Данияр Серіков', 'Практика по Go', 20, 0, '11:00', '12:30'],
      ['A-204', 'Мадина Ахметова', 'Семинар по экономике', 45, -1, '10:00', '11:30'],
      ['C-001', 'Студсовет', 'Общее собрание', 150, -2, '15:00', '17:00'],
      ['B-14',  'Ержан Төлеуов', 'Лабораторная по Python', 18, -3, '13:00', '14:30'],
      ['A-310', 'Әсел Қайратқызы', 'Консультация', 12, -4, '16:00', '17:00'],
      ['B-201', 'Нұрлан Бекұлы', 'Настройка сетей', 14, -5, '09:00', '11:00'],
      ['A-101', 'Айгүл Нұрлановна', 'Лекция по базам данных', 100, -7, '09:00', '10:30'],
      ['C-105', 'Кафедра ИТ', 'Заседание кафедры', 10, -6, '14:00', '15:00'],
      ['B-12',  'Данияр Серіков', 'Практика по Go', 22, 1, '11:00', '12:30'],
      ['A-204', 'Мадина Ахметова', 'Семинар по экономике', 40, 2, '10:00', '11:30'],
      ['C-001', 'Деканат', 'Встреча с первокурсниками', 180, 3, '12:00', '14:00']
    ];
    for (const [room, who, why, n, day, s, e] of demo) {
      await conn.query(
        `INSERT INTO bookings (room_id, booked_by, purpose, attendees, booking_date, start_time, end_time)
         SELECT id, ?, ?, ?, DATE_ADD(CURDATE(), INTERVAL ? DAY), ?, ? FROM rooms WHERE name = ?`,
        [who, why, n, day, s, e, room]
      );
    }
  }
  await conn.end();

  pool = mysql.createPool({
    ...DB_CONFIG,
    database: DB_NAME,
    dateStrings: true, // DATE/TIME приходят строками, без сдвигов часовых поясов
    waitForConnections: true,
    connectionLimit: 10
  });
}

const PORT = Number(process.env.PORT) || 3000;

// Рабочие часы бронирования
const OPEN = '08:00';
const CLOSE = '22:00';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TYPES = ['lecture', 'computer', 'lab', 'conference'];

const app = express();
app.disable('x-powered-by'); // не раскрываем, на чём написан сервер
app.use(cors());

// Заголовки безопасности
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// Журнал запросов: метод, адрес, статус, время. Тело запроса (пароли!) НЕ пишется.
const LOG_DIR = path.join(__dirname, 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
const accessLog = fs.createWriteStream(path.join(LOG_DIR, 'access.log'), { flags: 'a' });
app.use('/api', (req, res, next) => {
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    accessLog.write(`${new Date().toISOString()} ${req.ip} ${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms.toFixed(1)}ms\n`);
  });
  next();
});

app.use(express.json({ limit: '100kb' }));
// Битый JSON -> 400 (а не HTML-страница с ошибкой)
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return fail(res, 400, 'bad_json');
  if (err.type === 'entity.too.large') return fail(res, 413, 'too_large');
  next(err);
});
app.use(express.static(path.join(__dirname, 'public')));

function nowLocal() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    time: `${p(d.getHours())}:${p(d.getMinutes())}`
  };
}

// Ошибки отдаются кодом — фронтенд переводит их на выбранный язык
function fail(res, status, code, params) {
  return res.status(status).json({ error: code, params: params || {} });
}

// Внутренние детали ошибки пишем только в консоль сервера, клиенту — общий код
function serverError(res, err) {
  console.error('[500]', err.code || '', err.message);
  if (!res.headersSent) res.status(500).json({ error: 'server' });
}

const publicUser = u => ({ id: u.id, full_name: u.full_name, email: u.email, phone: u.phone, role: u.role, created_at: u.created_at });

// ---------------- АВТОРИЗАЦИЯ ----------------

async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query(
    'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))',
    [token, userId, SESSION_DAYS]
  );
  return token;
}

// Проверяет токен из заголовка Authorization: Bearer <token>
async function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!/^[a-f0-9]{64}$/.test(token)) return fail(res, 401, 'auth_required');
  try {
    const [rows] = await pool.query(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > NOW()`, [token]
    );
    if (!rows.length) return fail(res, 401, 'auth_required');
    req.user = rows[0];
    req.token = token;
    next();
  } catch (err) {
    serverError(res, err);
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
  next();
}

app.post('/api/auth/register', async (req, res) => {
  const full_name = String(req.body.full_name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const phone = String(req.body.phone || '').trim();
  const password = String(req.body.password || '');

  if (full_name.length < 2) return fail(res, 400, 'name_short');
  if (!EMAIL_RE.test(email)) return fail(res, 400, 'email_bad');
  if (phone && !/^\+?[\d\s()-]{7,20}$/.test(phone)) return fail(res, 400, 'phone_bad');
  if (password.length < 8 || !/[A-Za-zА-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]/.test(password) || !/\d/.test(password)) {
    return fail(res, 400, 'password_weak');
  }

  try {
    const [r] = await pool.query(
      'INSERT INTO users (full_name, email, phone, password_hash) VALUES (?, ?, ?, ?)',
      [full_name, email, phone, hashPassword(password)]
    );
    const [[user]] = await pool.query('SELECT * FROM users WHERE id = ?', [r.insertId]);
    const token = await createSession(user.id);
    res.status(201).json({ token, user: publicUser(user) });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return fail(res, 409, 'email_taken');
    serverError(res, err);
  }
});

// Защита от подбора пароля: 5 неудачных попыток на email+IP -> блокировка на 5 минут
const MAX_TRIES = 5, LOCK_MS = 5 * 60 * 1000;
const loginFails = new Map();

app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!email || !password) return fail(res, 400, 'fill_all');
  const key = email + '|' + req.ip;
  const f = loginFails.get(key);
  if (f && f.count >= MAX_TRIES && Date.now() - f.last < LOCK_MS) return fail(res, 429, 'too_many');
  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    const user = rows[0];
    if (!user || !checkPassword(password, user.password_hash)) {
      const cur = f && Date.now() - f.last < LOCK_MS ? f : { count: 0 };
      loginFails.set(key, { count: cur.count + 1, last: Date.now() });
      return fail(res, 401, 'login_bad');
    }
    loginFails.delete(key);
    await pool.query('DELETE FROM sessions WHERE expires_at <= NOW()');
    const token = await createSession(user.id);
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    serverError(res, err);
  }
});

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

app.get('/api/auth/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

app.post('/api/auth/logout', auth, async (req, res) => {
  await pool.query('DELETE FROM sessions WHERE token = ?', [req.token]);
  res.json({ success: true });
});

// Все остальные /api-маршруты — только для вошедших пользователей
app.use('/api', auth);

// :id должен быть положительным целым числом
app.param('id', (req, res, next, id) => {
  if (!/^[1-9]\d{0,9}$/.test(id)) return fail(res, 400, 'bad_id');
  next();
});

// ---------------- ПОЛЬЗОВАТЕЛИ (админ) ----------------

app.get('/api/users', adminOnly, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.role, u.created_at,
              (SELECT COUNT(*) FROM bookings b WHERE b.user_id = u.id) AS bookings
       FROM users u ORDER BY u.created_at DESC`
    );
    res.json(rows);
  } catch (err) {
    serverError(res, err);
  }
});

app.put('/api/users/:id/role', adminOnly, async (req, res) => {
  const role = req.body.role;
  if (!['user', 'admin'].includes(role)) return fail(res, 400, 'fill_all');
  if (Number(req.params.id) === req.user.id) return fail(res, 400, 'self_role');
  try {
    const [r] = await pool.query('UPDATE users SET role = ? WHERE id = ?', [role, req.params.id]);
    if (!r.affectedRows) return fail(res, 404, 'user_not_found');
    res.json({ success: true });
  } catch (err) {
    serverError(res, err);
  }
});

app.delete('/api/users/:id', adminOnly, async (req, res) => {
  if (Number(req.params.id) === req.user.id) return fail(res, 400, 'self_delete');
  try {
    const [r] = await pool.query('DELETE FROM users WHERE id = ?', [req.params.id]);
    if (!r.affectedRows) return fail(res, 404, 'user_not_found');
    res.json({ success: true });
  } catch (err) {
    serverError(res, err);
  }
});

// ---------------- АУДИТОРИИ ----------------

function readRoom(body) {
  const n = String(body.name || '').trim();
  const b = String(body.building || '').trim();
  const cap = Number(body.capacity);
  const floor = Number(body.floor);
  if (!n || !b || !Number.isInteger(cap) || cap < 1 || cap > 1000 || !TYPES.includes(body.type)) return null;
  return [n, b, Number.isInteger(floor) ? floor : 1, cap, body.type, String(body.equipment || '').trim()];
}

app.get('/api/rooms', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM rooms ORDER BY building, name');
    res.json(rows);
  } catch (err) {
    serverError(res, err);
  }
});

app.post('/api/rooms', adminOnly, async (req, res) => {
  const v = readRoom(req.body);
  if (!v) return fail(res, 400, 'room_fields');
  try {
    const [r] = await pool.query(
      'INSERT INTO rooms (name, building, floor, capacity, type, equipment) VALUES (?, ?, ?, ?, ?, ?)', v
    );
    res.status(201).json({ success: true, id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return fail(res, 409, 'room_dup');
    serverError(res, err);
  }
});

app.put('/api/rooms/:id', adminOnly, async (req, res) => {
  const v = readRoom(req.body);
  if (!v) return fail(res, 400, 'room_fields');
  try {
    const [r] = await pool.query(
      'UPDATE rooms SET name = ?, building = ?, floor = ?, capacity = ?, type = ?, equipment = ? WHERE id = ?',
      [...v, req.params.id]
    );
    if (!r.affectedRows) return fail(res, 404, 'room_not_found');
    res.json({ success: true });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return fail(res, 409, 'room_dup');
    serverError(res, err);
  }
});

app.delete('/api/rooms/:id', adminOnly, async (req, res) => {
  try {
    const [r] = await pool.query('DELETE FROM rooms WHERE id = ?', [req.params.id]);
    if (!r.affectedRows) return fail(res, 404, 'room_not_found');
    res.json({ success: true });
  } catch (err) {
    serverError(res, err);
  }
});

// ---------------- БРОНИРОВАНИЯ ----------------

app.get('/api/bookings', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT b.id, b.room_id, b.user_id, r.name AS room, r.building, b.booked_by, b.purpose, b.attendees,
              b.booking_date, TIME_FORMAT(b.start_time, '%H:%i') AS start_time,
              TIME_FORMAT(b.end_time, '%H:%i') AS end_time, b.status
       FROM bookings b JOIN rooms r ON r.id = b.room_id
       ORDER BY b.booking_date DESC, b.start_time DESC`
    );
    res.json(rows);
  } catch (err) {
    serverError(res, err);
  }
});

app.post('/api/bookings', async (req, res) => {
  const { room_id, purpose, booking_date, start_time, end_time, attendees } = req.body;
  const who = String(req.body.booked_by || '').trim() || req.user.full_name;
  const why = String(purpose || '').trim();
  const n = Number(attendees) || 1;

  if (!room_id || !why || !DATE_RE.test(booking_date || '') ||
      !TIME_RE.test(start_time || '') || !TIME_RE.test(end_time || '')) {
    return fail(res, 400, 'fill_all');
  }
  if (start_time >= end_time) return fail(res, 400, 'end_after_start');
  if (start_time < OPEN || end_time > CLOSE) return fail(res, 400, 'work_hours', { open: OPEN, close: CLOSE });
  const now = nowLocal();
  if (booking_date < now.date || (booking_date === now.date && start_time < now.time)) {
    return fail(res, 400, 'past_time');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Блокируем строку аудитории, чтобы две брони одновременно не пересеклись
    const [rooms] = await conn.query('SELECT id, name, capacity FROM rooms WHERE id = ? FOR UPDATE', [room_id]);
    const room = rooms[0];
    if (!room) {
      await conn.rollback();
      return fail(res, 404, 'room_not_found');
    }
   // if (n > room.capacity) {
    //  await conn.rollback();
      //return fail(res, 400, 'capacity', { room: room.name, cap: room.capacity });
    //}

    // Пересечение интервалов: начало < чужой конец И конец > чужое начало
    const [clash] = await conn.query(
      `SELECT booked_by, TIME_FORMAT(start_time, '%H:%i') AS s, TIME_FORMAT(end_time, '%H:%i') AS e
       FROM bookings
       WHERE room_id = ? AND booking_date = ? AND status = 'active' AND start_time < ? AND end_time > ?`,
      [room_id, booking_date, end_time, start_time]
    );
    if (clash.length) {
      await conn.rollback();
      const c = clash[0];
      return fail(res, 409, 'busy', { s: c.s, e: c.e, who: c.booked_by });
    }

    const [r] = await conn.query(
      `INSERT INTO bookings (room_id, user_id, booked_by, purpose, attendees, booking_date, start_time, end_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [room_id, req.user.id, who, why, n, booking_date, start_time, end_time]
    );
    await conn.commit();
    res.status(201).json({ success: true, id: r.insertId });
  } catch (err) {
    await conn.rollback();
    serverError(res, err);
  } finally {
    conn.release();
  }
});

// Отменить может владелец брони или администратор
app.put('/api/bookings/:id/cancel', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT user_id FROM bookings WHERE id = ?', [req.params.id]);
    if (!rows.length) return fail(res, 404, 'booking_not_found');
    if (req.user.role !== 'admin' && rows[0].user_id !== req.user.id) return fail(res, 403, 'forbidden');
    await pool.query("UPDATE bookings SET status = 'cancelled' WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    serverError(res, err);
  }
});

// ---------------- СТАТИСТИКА ДЛЯ ДИАГРАММ ----------------
// ?from=YYYY-MM-DD&to=YYYY-MM-DD (по умолчанию: последние 14 дней + 7 вперёд)

app.get('/api/stats', async (req, res) => {
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const today = nowLocal().date;
  let from = DATE_RE.test(req.query.from || '') ? req.query.from : addDays(today, -13);
  let to = DATE_RE.test(req.query.to || '') ? req.query.to : addDays(today, 7);
  if (from > to) [from, to] = [to, from];
  const range = 'b.booking_date BETWEEN ? AND ?';
  const params = [from, to];
  const HOURS = 'TIME_TO_SEC(TIMEDIFF(b.end_time, b.start_time)) / 3600';

  try {
    const [[totals]] = await pool.query(
      `SELECT COUNT(*) AS total,
              SUM(b.status = 'active') AS active,
              SUM(b.status = 'cancelled') AS cancelled,
              COALESCE(ROUND(AVG(CASE WHEN b.status = 'active' THEN ${HOURS} END), 2), 0) AS avg_hours,
              COALESCE(ROUND(SUM(CASE WHEN b.status = 'active' THEN ${HOURS} END), 1), 0) AS hours,
              COALESCE(SUM(CASE WHEN b.status = 'active' THEN b.attendees END), 0) AS people
       FROM bookings b WHERE ${range}`, params
    );
    const [[{ users }]] = await pool.query('SELECT COUNT(*) AS users FROM users');

    const [byRoom] = await pool.query(
      `SELECT r.id, r.name, r.type, COUNT(b.id) AS count, COALESCE(ROUND(SUM(${HOURS}), 1), 0) AS hours
       FROM rooms r LEFT JOIN bookings b ON b.room_id = r.id AND b.status = 'active' AND ${range}
       GROUP BY r.id, r.name, r.type ORDER BY hours DESC, r.name`, params
    );
    const [byType] = await pool.query(
      `SELECT r.type, COUNT(*) AS count FROM bookings b JOIN rooms r ON r.id = b.room_id
       WHERE b.status = 'active' AND ${range} GROUP BY r.type`, params
    );
    const [byDay] = await pool.query(
      `SELECT b.booking_date AS day, COUNT(*) AS count FROM bookings b
       WHERE b.status = 'active' AND ${range} GROUP BY b.booking_date ORDER BY b.booking_date`, params
    );
    const [byHour] = await pool.query(
      `SELECT HOUR(b.start_time) AS hour, COUNT(*) AS count FROM bookings b
       WHERE b.status = 'active' AND ${range} GROUP BY HOUR(b.start_time) ORDER BY hour`, params
    );

    res.json({ from, to, totals: { ...totals, users }, byRoom, byType, byDay, byHour });
  } catch (err) {
    serverError(res, err);
  }
});

// Несуществующий API-маршрут -> 404 в JSON
app.use('/api', (req, res) => fail(res, 404, 'not_found'));
// Любая другая непойманная ошибка -> 500 без деталей
app.use((err, req, res, next) => serverError(res, err));

initDb()
  .then(() => {
    console.log('Успешное подключение к базе данных MySQL!');
    console.log(`Админ по умолчанию: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`);
    app.listen(PORT, () => console.log(`Сервер запущен: http://localhost:${PORT}`));
  })
  .catch(err => {
    console.error('Ошибка подключения к MySQL:', err.message);
    console.error('Проверьте, что MySQL в XAMPP запущен (зелёный).');
    process.exit(1);
  });
