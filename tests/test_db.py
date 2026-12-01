"""Тапсырма №3. Деректер қорының интеграциялық тестілеуі (прямое подключение к MySQL)."""
import pytest
import pymysql
from conftest import DB, uid, future_date

pytestmark = pytest.mark.db


@pytest.fixture
def conn():
    c = pymysql.connect(**DB, charset="utf8mb4", autocommit=False, cursorclass=pymysql.cursors.DictCursor)
    yield c
    c.rollback()
    c.close()


def test_1_connect(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT 1 AS ok")
        assert cur.fetchone()["ok"] == 1
        cur.execute("SHOW TABLES")
        tables = {list(r.values())[0] for r in cur.fetchall()}
    assert {"rooms", "bookings", "users", "sessions"} <= tables


def test_2_to_5_crud(conn):
    name = uid("DB")
    with conn.cursor() as cur:
        # 2. INSERT
        cur.execute("INSERT INTO rooms (name, building, floor, capacity, type) VALUES (%s,'DB-тест',1,10,'lab')", (name,))
        rid = cur.lastrowid
        conn.commit()
        # 3. SELECT
        cur.execute("SELECT * FROM rooms WHERE id=%s", (rid,))
        assert cur.fetchone()["name"] == name
        # 4. UPDATE
        cur.execute("UPDATE rooms SET capacity=25 WHERE id=%s", (rid,))
        conn.commit()
        cur.execute("SELECT capacity FROM rooms WHERE id=%s", (rid,))
        assert cur.fetchone()["capacity"] == 25
        # 5. DELETE
        cur.execute("DELETE FROM rooms WHERE id=%s", (rid,))
        conn.commit()
        cur.execute("SELECT COUNT(*) AS c FROM rooms WHERE id=%s", (rid,))
        assert cur.fetchone()["c"] == 0


def test_6_transaction_rollback_on_error(conn):
    """Әдейі қате: міндетті өріске NULL. Транзакция толық кері қайтарылуы керек."""
    name = uid("TX")
    with conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) AS c FROM rooms")
        before = cur.fetchone()["c"]
        try:
            cur.execute("START TRANSACTION")
            cur.execute("INSERT INTO rooms (name, building, capacity, type) VALUES (%s,'TX',10,'lab')", (name,))
            cur.execute("INSERT INTO rooms (name, building, capacity, type) VALUES (%s,NULL,10,'lab')", (name + "b",))
            conn.commit()
            pytest.fail("MySQL должен был отклонить NULL в NOT NULL поле")
        except pymysql.err.IntegrityError as e:
            assert e.args[0] == 1048  # Column cannot be null
            conn.rollback()
        cur.execute("SELECT COUNT(*) AS c FROM rooms")
        assert cur.fetchone()["c"] == before          # база не изменилась
        cur.execute("SELECT COUNT(*) AS c FROM rooms WHERE name=%s", (name,))
        assert cur.fetchone()["c"] == 0                # первая вставка тоже откатилась


def test_foreign_key_integrity(conn):
    with conn.cursor() as cur:
        with pytest.raises(pymysql.err.IntegrityError):
            cur.execute("""INSERT INTO bookings (room_id, booked_by, purpose, booking_date, start_time, end_time)
                           VALUES (999999999, 'x', 'x', %s, '10:00', '11:00')""", (future_date(),))
        conn.rollback()


def test_cascade_delete_room_removes_bookings(conn):
    with conn.cursor() as cur:
        cur.execute("INSERT INTO rooms (name, building, capacity, type) VALUES (%s,'C',10,'lab')", (uid("CAS"),))
        rid = cur.lastrowid
        cur.execute("""INSERT INTO bookings (room_id, booked_by, purpose, booking_date, start_time, end_time)
                       VALUES (%s,'x','x',%s,'10:00','11:00')""", (rid, future_date()))
        conn.commit()
        cur.execute("DELETE FROM rooms WHERE id=%s", (rid,))
        conn.commit()
        cur.execute("SELECT COUNT(*) AS c FROM bookings WHERE room_id=%s", (rid,))
        assert cur.fetchone()["c"] == 0


def test_api_error_leaves_db_unchanged(user, room):
    """Ошибка на уровне API (вместимость превышена) не должна оставить запись в БД."""
    c = pymysql.connect(**DB, charset="utf8mb4", cursorclass=pymysql.cursors.DictCursor)
    try:
        with c.cursor() as cur:
            cur.execute("SELECT COUNT(*) AS n FROM bookings WHERE room_id=%s", (room["id"],))
            before = cur.fetchone()["n"]
        r = user.post("/bookings", json={"room_id": room["id"], "purpose": "Слишком много", "attendees": 999,
                                         "booking_date": future_date(45), "start_time": "10:00", "end_time": "11:00"})
        assert r.status_code == 400 and r.json()["error"] == "capacity"
        with c.cursor() as cur:
            cur.execute("SELECT COUNT(*) AS n FROM bookings WHERE room_id=%s", (room["id"],))
            assert cur.fetchone()["n"] == before
    finally:
        c.close()


def test_passwords_are_hashed(user_account):
    c = pymysql.connect(**DB, charset="utf8mb4", cursorclass=pymysql.cursors.DictCursor)
    try:
        with c.cursor() as cur:
            cur.execute("SELECT password_hash FROM users WHERE email=%s", (user_account["email"],))
            h = cur.fetchone()["password_hash"]
        assert user_account["password"] not in h and ":" in h and len(h) > 100
    finally:
        c.close()
