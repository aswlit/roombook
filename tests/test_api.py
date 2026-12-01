"""Тапсырма №2. REST API интеграциялық тестілеу (клиент -> сервер -> MySQL)."""
import pytest
from conftest import uid, future_date

pytestmark = pytest.mark.integration


# ---------- 5 основных операций ----------

def test_get_rooms_returns_200_and_list(admin):
    r = admin.get("/rooms")
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data, list) and len(data) > 0
    assert {"id", "name", "building", "capacity", "type"} <= set(data[0])


def test_post_room_returns_201_and_is_saved(admin):
    name = uid("POST")
    r = admin.post("/rooms", json={"name": name, "building": "Тест", "floor": 2, "capacity": 15, "type": "lecture"})
    assert r.status_code == 201
    new_id = r.json()["id"]
    saved = [x for x in admin.get("/rooms").json() if x["id"] == new_id]
    assert saved and saved[0]["name"] == name and saved[0]["capacity"] == 15
    admin.delete(f"/rooms/{new_id}")


def test_put_room_returns_200_and_updates(admin, room):
    upd = dict(room, capacity=35, equipment="Проектор")
    r = admin.put(f"/rooms/{room['id']}", json=upd)
    assert r.status_code == 200
    saved = next(x for x in admin.get("/rooms").json() if x["id"] == room["id"])
    assert saved["capacity"] == 35 and saved["equipment"] == "Проектор"


def test_delete_room_returns_200_and_removes(admin):
    r = admin.post("/rooms", json={"name": uid("DEL"), "building": "Тест", "capacity": 10, "type": "lab"})
    rid = r.json()["id"]
    r = admin.delete(f"/rooms/{rid}")
    assert r.status_code == 200
    assert all(x["id"] != rid for x in admin.get("/rooms").json())


def test_bad_request_returns_400(admin):
    r = admin.post("/rooms", json={"name": "", "building": "", "capacity": -5, "type": "kitchen"})
    assert r.status_code == 400
    assert r.json()["error"] == "room_fields"


def test_unknown_route_returns_404(admin):
    r = admin.get("/no-such-endpoint")
    assert r.status_code == 404


# ---------- Қосымша күрделі тапсырма ----------

def test_empty_body_is_rejected(admin):
    r = admin.post("/rooms", json={})
    assert r.status_code == 400


def test_malformed_json_returns_400(admin):
    r = admin.post("/rooms", data='{"name": "A-1", "capacity": ')  # обрезанный JSON
    assert r.status_code == 400
    assert r.json()["error"] == "bad_json"


def test_nonexistent_user_id_returns_404(admin):
    r = admin.put("/users/999999999/role", json={"role": "admin"})
    assert r.status_code == 404
    r = admin.delete("/users/999999999")
    assert r.status_code == 404


def test_nonexistent_room_returns_404(admin):
    assert admin.delete("/rooms/999999999").status_code == 404
    assert admin.put("/rooms/999999999", json={"name": "X", "building": "Y", "capacity": 5, "type": "lab"}).status_code == 404


def test_invalid_id_format_returns_400(admin):
    assert admin.delete("/rooms/abc").status_code == 400


def test_protected_resource_without_token_returns_401(anon):
    r = anon.get("/rooms")
    assert r.status_code == 401
    assert r.json()["error"] == "auth_required"


# ---------- Полный сценарий брони ----------

def test_booking_full_flow(user, admin, room):
    date = future_date(40)
    r = user.post("/bookings", json={"room_id": room["id"], "purpose": "Интеграционный тест", "attendees": 5,
                                     "booking_date": date, "start_time": "10:00", "end_time": "11:00"})
    assert r.status_code == 201
    bid = r.json()["id"]
    listed = next(b for b in user.get("/bookings").json() if b["id"] == bid)
    assert listed["status"] == "active" and listed["room"] == room["name"]

    # пересечение -> 409
    r = user.post("/bookings", json={"room_id": room["id"], "purpose": "Пересечение", "attendees": 5,
                                     "booking_date": date, "start_time": "10:30", "end_time": "11:30"})
    assert r.status_code == 409 and r.json()["error"] == "busy"

    # отмена владельцем
    assert user.put(f"/bookings/{bid}/cancel").status_code == 200
    listed = next(b for b in admin.get("/bookings").json() if b["id"] == bid)
    assert listed["status"] == "cancelled"


def test_stats_endpoint(admin):
    r = admin.get("/stats", params={"from": future_date(-30), "to": future_date(30)})
    assert r.status_code == 200
    body = r.json()
    assert {"totals", "byRoom", "byType", "byDay", "byHour"} <= set(body)
