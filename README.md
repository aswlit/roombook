# RoomBook — бронирование аудиторий

Node.js (Express) + MySQL (XAMPP) + HTML/CSS/JS. Интерфейс на трёх языках: русский, қазақша, English.

## Запуск

1. В XAMPP запустите **MySQL** (должен стать зелёным).
2. В папке проекта:
   ```
   npm install        # если нет папки node_modules
   node server.js
   ```
3. Откройте http://localhost:3000

База `roombook_db`, таблицы и демо-данные создаются автоматически. Старая база тоже подойдёт: колонка `user_id` добавится сама.

**Администратор по умолчанию:** `admin@roombook.kz` / `admin123`.
Новые пользователи регистрируются сами и получают роль «Пользователь». Сделать человека админом можно на вкладке «Пользователи».

## Что умеет система

| Модуль | Возможности |
|---|---|
| Вход / регистрация | Пароль хешируется (scrypt + соль), сессия на 7 дней (токен в таблице `sessions`), выход из системы, 5 неудачных входов → блокировка на 5 минут |
| Язык | RU / KZ / EN, выбор сохраняется в браузере |
| Аудитории | Поиск, фильтры (корпус, тип, вместимость, «свободна в это время»), сортировка, пагинация; админ: добавить / **изменить** / удалить |
| Расписание | Таймлайн по дню, стрелки ‹ ›, линия «сейчас», клик по пустому месту → бронь на это время, свои брони выделены оранжевым |
| Бронирования | Поиск, фильтры, «Только мои», пагинация, CSV-экспорт; отменить может владелец брони или админ |
| Забронировать | Проверка времени, вместимости и пересечений + мини-таймлайн дня |
| Аналитика | KPI и 4 диаграммы (загрузка аудиторий, типы, по дням, по часам), вид «Таблица», каждую диаграмму и все сразу можно открыть в отдельном окне |
| Пользователи (админ) | Список, поиск, смена роли, удаление |

## Архитектура (Тапсырма №1)

```mermaid
flowchart LR
  UI["Браузер<br/>index.html · app.js · i18n.js · charts.js"] -- "HTTP JSON + Bearer токен" --> API
  subgraph Server["Node.js / Express — server.js"]
    SEC["Безопасность<br/>заголовки, лимит JSON, журнал logs/access.log"] --> AUTH["Авторизация<br/>/api/auth/*  · auth() · adminOnly()"]
    AUTH --> API["REST API<br/>/rooms /bookings /users /stats"]
  end
  API -- "mysql2, параметризованные запросы,<br/>транзакция FOR UPDATE при брони" --> DB[("MySQL (XAMPP)<br/>users · sessions · rooms · bookings")]
```

| Компонент | Возможные ошибки | Нужен интеграционный тест |
|---|---|---|
| Интерфейс | сервер недоступен; истёк токен | да (UI ↔ API) |
| Сервер / API | неверный JSON; несуществующий id | да |
| База данных | MySQL выключен; нарушение NOT NULL / FOREIGN KEY | да (API ↔ БД) |
| Авторизация | неверный пароль; подбор пароля | да |
| Роли | пользователь вызывает действие админа; чужая бронь | да |
| Безопасность | утечка текста SQL-ошибки; пароль в логах | да |

### API

| Метод | Путь | Доступ | Коды |
|---|---|---|---|
| POST | /api/auth/register | все | 201, 400, 409 |
| POST | /api/auth/login | все | 200, 400, 401, 429 |
| GET | /api/auth/me · POST /api/auth/logout | вошедший | 200, 401 |
| GET | /api/rooms · /api/bookings · /api/stats | вошедший | 200, 401 |
| POST / PUT / DELETE | /api/rooms[/:id] | админ | 201/200, 400, 403, 404, 409 |
| POST | /api/bookings | вошедший | 201, 400, 404, 409 |
| PUT | /api/bookings/:id/cancel | владелец или админ | 200, 403, 404 |
| GET / PUT / DELETE | /api/users[/:id/role] | админ | 200, 403, 404 |
| GET | /api/health | все | 200 |

## Тестирование (ЛР №8)

```
pip install -r requirements-test.txt
node server.js            # в отдельном окне, MySQL должен работать
pytest                    # все тесты
pytest -m security        # только безопасность
pytest --junitxml=reports/junit.xml   # отчёт
```

| Файл | Что проверяет | Задание |
|---|---|---|
| `tests/test_api.py` | GET/POST/PUT/DELETE, 400/404, пустое тело, битый JSON, несуществующий id, запрос без токена, полный сценарий брони | №2 |
| `tests/test_db.py` | подключение, INSERT/SELECT/UPDATE/DELETE, **откат транзакции** при NULL в NOT NULL, FOREIGN KEY, каскадное удаление, пароли хранятся хешем | №3 |
| `tests/test_security.py` | пустой пароль, неверный логин, 401 без токена, 400 на неверный формат, 403 для действий админа, слабые пароли, SQL-инъекция, XSS, ограничение подбора, выход из системы, пароль не пишется в лог | №5 |
| `tests/test_validation.py` | нормальные случаи, граничные значения (08:00/22:00, вместимость ровно / +1), ошибки ввода | №6 |
| `load/locustfile.py` | нагрузка: регистрация, списки, статистика, брони | №4 |
| `.github/workflows/test.yml` | GitHub Actions: MySQL 8 + сервер + pytest + короткий Locust + Bandit, отчёты в artifacts | №7 |

Нагрузочные сценарии из задания:

```
locust -f load/locustfile.py --host http://localhost:3000 --headless -u 5   -r 5  -t 1m --csv reports/u5   --html reports/u5.html
locust -f load/locustfile.py --host http://localhost:3000 --headless -u 20  -r 10 -t 2m --csv reports/u20  --html reports/u20.html
locust -f load/locustfile.py --host http://localhost:3000 --headless -u 50  -r 10 -t 3m --csv reports/u50  --html reports/u50.html
locust -f load/locustfile.py --host http://localhost:3000 --headless -u 100 -r 20 -t 3m --csv reports/u100 --html reports/u100.html
```

Для «әдейі қате» в CI: например, в `server.js` уберите проверку `if (n > room.capacity)` → сделайте push → в GitHub Actions упадут `test_capacity_exact_ok_and_plus_one_rejected` и `test_api_error_leaves_db_unchanged` → верните проверку.
