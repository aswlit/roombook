"""Тапсырма №6. Автоматты тесттер: қалыпты жағдайлар, шекаралық мәндер, қате енгізу."""
import datetime
import pytest
from conftest import future_date, uid


def book(client, room, **kw):
    body = {"room_id": room["id"], "purpose": "pytest", "attendees": 5,
            "booking_date": future_date(60), "start_time": "10:00", "end_time": "11:00"}
    body.update(kw)
    return client.post("/bookings", json=body)


# ---------- Қалыпты жағдайлар ----------

def test_normal_booking(user, room):
    assert book(user, room).status_code == 201


def test_booked_by_defaults_to_user_name(user, room):
    r = book(user, room, start_time="15:00", end_time="16:00")
    bid = r.json()["id"]
    b = next(x for x in user.get("/bookings").json() if x["id"] == bid)
    assert b["booked_by"] == "Тестовый Пользователь"


def test_adjacent_bookings_allowed(user, room):
    """Конец одной брони = начало другой — это НЕ пересечение."""
    d = future_date(61)
    assert book(user, room, booking_date=d, start_time="09:00", end_time="10:00").status_code == 201
    assert book(user, room, booking_date=d, start_time="10:00", end_time="11:00").status_code == 201


# ---------- Шекаралық мәндер ----------

def test_working_hours_boundaries_ok(user, room):
    d = future_date(62)
    assert book(user, room, booking_date=d, start_time="08:00", end_time="09:00").status_code == 201
    assert book(user, room, booking_date=d, start_time="21:00", end_time="22:00").status_code == 201


def test_before_open_and_after_close_rejected(user, room):
    assert book(user, room, start_time="07:30", end_time="08:30").json()["error"] == "work_hours"
    assert book(user, room, start_time="21:30", end_time="22:30").json()["error"] == "work_hours"


def test_capacity_exact_ok_and_plus_one_rejected(user, room):
    d = future_date(63)
    assert book(user, room, booking_date=d, attendees=room["capacity"]).status_code == 201
    r = book(user, room, booking_date=d, start_time="12:00", end_time="13:00", attendees=room["capacity"] + 1)
    assert r.status_code == 400 and r.json()["error"] == "capacity"


def test_room_capacity_boundaries(admin):
    ok = admin.post("/rooms", json={"name": uid("C1"), "building": "B", "capacity": 1, "type": "lab"})
    assert ok.status_code == 201
    admin.delete(f"/rooms/{ok.json()['id']}")
    assert admin.post("/rooms", json={"name": uid("C0"), "building": "B", "capacity": 0, "type": "lab"}).status_code == 400
    assert admin.post("/rooms", json={"name": uid("CX"), "building": "B", "capacity": 1001, "type": "lab"}).status_code == 400


# ---------- Қате енгізу ----------

def test_end_before_start_rejected(user, room):
    r = book(user, room, start_time="12:00", end_time="11:00")
    assert r.status_code == 400 and r.json()["error"] == "end_after_start"


def test_equal_start_end_rejected(user, room):
    assert book(user, room, start_time="12:00", end_time="12:00").json()["error"] == "end_after_start"


def test_past_date_rejected(user, room):
    yesterday = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()
    r = book(user, room, booking_date=yesterday)
    assert r.status_code == 400 and r.json()["error"] == "past_time"


def test_missing_purpose_rejected(user, room):
    assert book(user, room, purpose="   ").status_code == 400


def test_nonexistent_room_booking_404(user):
    r = user.post("/bookings", json={"room_id": 999999999, "purpose": "x", "attendees": 1,
                                     "booking_date": future_date(64), "start_time": "10:00", "end_time": "11:00"})
    assert r.status_code == 404


def test_duplicate_room_name_conflict(admin, room):
    r = admin.post("/rooms", json={"name": room["name"], "building": "B", "capacity": 5, "type": "lab"})
    assert r.status_code == 409 and r.json()["error"] == "room_dup"


@pytest.mark.parametrize("email", ["plain", "a@b", "@mail.kz", "user@.kz", ""])
def test_invalid_email_rejected(anon, email):
    r = anon.post("/auth/register", json={"full_name": "Тест", "email": email, "password": "Valid1234"})
    assert r.status_code == 400 and r.json()["error"] == "email_bad"


def test_duplicate_email_conflict(anon, user_account):
    r = anon.post("/auth/register", json={"full_name": "Дубль", "email": user_account["email"].upper(), "password": "Valid1234"})
    assert r.status_code == 409 and r.json()["error"] == "email_taken"
