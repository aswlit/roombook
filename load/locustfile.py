"""Тапсырма №4. Жүктемелік тестілеу (Locust).

Запуск с веб-интерфейсом:   locust -f load/locustfile.py --host http://localhost:3000
Без интерфейса (сценарий 3: 50 пользователей, 3 минуты, отчёт в CSV и HTML):
    locust -f load/locustfile.py --host http://localhost:3000 --headless -u 50 -r 10 -t 3m \
           --csv reports/load_50 --html reports/load_50.html

Сценарии из задания:  -u 5 -t 1m  |  -u 20 -t 2m  |  -u 50 -t 3m  |  -u 100 -t 3m
"""
import random
import uuid
import datetime

from locust import HttpUser, task, between


class RoomBookUser(HttpUser):
    wait_time = between(1, 3)

    def on_start(self):
        # каждый виртуальный пользователь регистрируется и получает свой токен
        email = f"load-{uuid.uuid4().hex[:10]}@test.kz"
        r = self.client.post("/api/auth/register",
                             json={"full_name": "Load User", "email": email, "password": "Load12345"},
                             name="/api/auth/register")
        self.headers = {"Authorization": "Bearer " + r.json().get("token", "")} if r.ok else {}
        self.rooms = []

    @task(5)
    def list_rooms(self):
        r = self.client.get("/api/rooms", headers=self.headers, name="/api/rooms")
        if r.ok:
            self.rooms = [x["id"] for x in r.json()]

    @task(4)
    def list_bookings(self):
        self.client.get("/api/bookings", headers=self.headers, name="/api/bookings")

    @task(2)
    def stats(self):
        self.client.get("/api/stats", headers=self.headers, name="/api/stats")

    @task(1)
    def me(self):
        self.client.get("/api/auth/me", headers=self.headers, name="/api/auth/me")

    @task(1)
    def make_booking(self):
        if not self.rooms:
            return
        day = (datetime.date.today() + datetime.timedelta(days=random.randint(100, 400))).isoformat()
        hour = random.randint(8, 20)
        # 409 (занято) — нормальный бизнес-ответ, не ошибка сервера
        with self.client.post("/api/bookings", headers=self.headers, name="/api/bookings [POST]", catch_response=True,
                              json={"room_id": random.choice(self.rooms), "purpose": "load test", "attendees": 1,
                                    "booking_date": day, "start_time": f"{hour:02d}:00", "end_time": f"{hour + 1:02d}:00"}) as r:
            if r.status_code in (201, 409):
                r.success()
