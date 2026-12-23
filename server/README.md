# Cat Hunt multiplayer server

## Local play on this PC (Windows)

1. Open the project in Godot and press Play.
2. Leave the server address as `ws://localhost:8080/ws`.
3. When you press **Create server** or **Find servers**, the game automatically starts `start_server.bat` if nothing is listening on port 8080.
4. On first launch, `start_server.bat` downloads a portable Node.js runtime into `server/runtime` and installs the `ws` package for this project. No separate Node.js installation or Windows PATH setup is required. Internet access is needed only for this first setup.
5. Keep the server console window open while playing.

You can also double-click `start_server.bat` manually. The portable runtime stays inside the project folder and is reused on later launches.

## Play with friends over the internet

`localhost` is only your own PC. For internet multiplayer, deploy this Node.js service first:

1. Push the project folder to a GitHub repository.
2. In Render choose **New → Blueprint** and select the repository (the included `render.yaml` describes the service), or create a Web Service with **Root Directory** `server`, **Build Command** `npm install`, **Start Command** `npm start`.
3. After deployment, open `https://YOUR-SERVICE.onrender.com/health`. It must return JSON containing `"ok":true`.
4. In Godot open **Настройки → Адрес сервера** and enter `wss://YOUR-SERVICE.onrender.com/ws`.
5. Share that same address with friends; they must enter it in their own game settings too.

The project does not contain a pre-deployed public server URL: the hosting account must be yours. Free hosts may sleep when idle, so the first connection can take longer.

## Ночное расписание

По умолчанию сервер доступен ежедневно с 08:00 до 23:00 по времени Украины (`Europe/Kyiv`). Пятница не исключение: расписание одинаковое для всех дней недели. В 23:00 активные комнаты завершаются и новые подключения блокируются; в 08:00 сервер снова принимает игроков.

Параметры можно менять переменными окружения `TIME_ZONE`, `OPEN_HOUR` и `CLOSE_HOUR`. Например, `OPEN_HOUR=9` и `CLOSE_HOUR=22`.

Важно: если бесплатный хостинг сам усыпляет процесс, он может проснуться только после запроса игрока. Сервер проверит расписание при подключении и не пустит игроков в закрытые часы. Это расписание не гарантирует круглосуточную доступность хостинга.

## Endpoints

- `GET /health` — service health and schedule.
- `GET /status` — current opening status and next transition.
- `GET /rooms` — public, joinable rooms.
- `WS /ws` — multiplayer protocol.

## Звуки

Звуковые наборы загружаются разработчиком один раз, а затем включаются в сам проект игры. Игрокам отдельно ничего скачивать не нужно. Запусти в PowerShell из корня проекта:

```powershell
powershell -ExecutionPolicy Bypass -File tools/download_audio_assets.ps1
```

Скрипт скачивает официальные CC0-паки Kenney и сохраняет исходные файлы лицензий. Без скачанных наборов игра продолжит работать, но дополнительные голоса и UI-звуки будут отключены.
