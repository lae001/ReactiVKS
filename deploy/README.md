# Развертывание

| Файл | Назначение |
|---|---|
| `docker-compose.dev.yml` | Инфраструктура для локальной разработки: PostgreSQL 16, Redis 7, Kafka (KRaft), kafka-ui, LiveKit |
| `docker-compose.yml` | Система целиком: nginx со статикой SPA, auth-, meeting-, realtime-, analytics- и emotion-ml-service, миграции, инфраструктура |
| `docker-compose.https.yml` | Дополнение для HTTPS, WSS и публикуемых медиапортов на Docker Desktop и Linux |
| `nginx/` | Образ nginx: сборка фронтенда и маршрутизация `/api/v1/*` и `/ws` по сервисам |
| `postgres/init/` | Роли и схемы сервисов при создании тома ([database.md](../docs/backend/database.md#инициализация-бд)) |
| `kafka/` | Топики ([events.md](../docs/api/events.md#топики)) и скрипт их создания для контейнера `kafka-init` |
| `livekit/livekit.dev.yaml` | Конфигурация LiveKit для разработки ([livekit-integration.md](../docs/api/livekit-integration.md)) |
| `.env.example` | Шаблон паролей; `deploy/.env` в git не попадает |

Полная схема развертывания – [06-deployment.md](../docs/architecture/06-deployment.md).

## Система целиком (`docker-compose.yml`)

```bash
cp deploy/.env.example deploy/.env           # заполнить пароли, SERVICE_TOKEN и ключи LiveKit
(cd backend && make jwt-key) && cp backend/secrets/jwt-private.pem deploy/secrets/   # ключ подписи JWT
docker compose -f deploy/docker-compose.dev.yml down                                 # LiveKit обоих – в сети хоста
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build --wait
docker compose -f deploy/docker-compose.yml --env-file deploy/.env exec auth-service \
    vks-auth create-admin --email admin@example.ru --display-name "Администратор"
```

Открыть <http://localhost> (порт – `NGINX_HTTP_PORT`). Порядок старта: `postgres` → `migrate-auth`, `migrate-meeting`
(миграции ролями сервисов) → `auth-service` → `meeting-service` → `realtime-service` → `nginx`. Analytics-service запускается после своих миграций, auth-service и Kafka; `kafka` → `kafka-init` (топики).
Образы Python-сервисов собираются одним `backend/Dockerfile` с аргументом `PACKAGE`.

| Путь | Куда |
|---|---|
| `/api/v1/auth/`, `/api/v1/users/`, `/api/v1/admin/users` | auth-service |
| `/api/v1/meetings`, `/join/`, `/participants/`, `/settings`, `/admin/meetings`, `/admin/health` | meeting-service |
| остальное | статика SPA (`index.html` для маршрутов фронтенда) |

`/webhooks`, `/internal`, `/health`, `/ready` наружу не проксируются. LiveKit присылает вебхуки на
`127.0.0.1:${MEETING_WEBHOOK_PORT}` – ключом `LIVEKIT_API_KEY`, конфигурация LiveKit задается в compose
(`LIVEKIT_CONFIG`). kafka-ui – профиль `dev`: `--profile dev`, <http://127.0.0.1:8090>.

## HTTPS-стенд на ПК

`docker-compose.https.yml` дополняет полный стек. Caddy обслуживает сайт и сигнализацию LiveKit по HTTPS/WSS, а LiveKit публикует ICE и встроенный TURN/UDP. Контейнеры общаются по сетям Compose. В Docker Desktop достаточно интеграции с Ubuntu в WSL, режим host networking не используется.

1. Заполните `deploy/.env` по `.env.example`, создайте ключ JWT по инструкции выше и загрузите модели командой `sh deploy/scripts/fetch-models.sh`. Для стенда с отдельными тестовыми данными используйте проект Compose `vks-demo`.
2. Для проверки на ПК задайте `VKS_HOST=localhost`, `LIVEKIT_HOST=livekit.localhost`, `HTTPS_BIND_ADDRESS=127.0.0.1`, `PUBLIC_BASE_URL=https://localhost` и `LIVEKIT_PUBLIC_URL=wss://livekit.localhost`. В `MEDIA_BIND_ADDRESS` и `LIVEKIT_NODE_IP` укажите LAN IPv4 компьютера. Caddy выпустит локальные сертификаты. Корневой сертификат Caddy находится в контейнере `https` по пути `/data/caddy/pki/authorities/local/root.crt`. Для проверки через браузер добавьте этот сертификат в доверенные на своём ПК.
3. Для доступа из интернета укажите в `VKS_HOST` и `LIVEKIT_HOST` два публичных DNS-имени, указывающих на ваш публичный IPv4. Для временного стенда подойдут имена `vks.<IPv4-с-дефисами>.sslip.io` и `livekit.<IPv4-с-дефисами>.sslip.io`. Укажите публичный IPv4 в `LIVEKIT_NODE_IP`, уберите `MEDIA_BIND_ADDRESS` из `.env` и задайте `HTTPS_BIND_ADDRESS=0.0.0.0`, `PUBLIC_BASE_URL=https://<VKS_HOST>`, `LIVEKIT_PUBLIC_URL=wss://<LIVEKIT_HOST>` и `AUTH_REGISTRATION_ENABLED=false`. При смене публичного IPv4 обновите `LIVEKIT_NODE_IP` и пересоздайте LiveKit. Для пользователей внутри домашней сети может понадобиться NAT loopback на роутере.
4. На роутере направьте `80/TCP`, `443/TCP`, `7881/TCP`, `7882/UDP`, `3478/UDP` и `30000–30063/UDP` для TURN relay на LAN-адрес Windows и разрешите входящий трафик на этих портах в брандмауэре. Docker Desktop публикует эти порты на Windows. Caddy получит публичные сертификаты после того, как DNS и проброс заработают. Сравните WAN IPv4 в настройках роутера с публичным IPv4 подключения при отключённом VPN. Если провайдер использует CGNAT, для прямого проброса потребуется публичный IPv4 от провайдера.

```bash
demo() {
    docker compose -p vks-demo -f deploy/docker-compose.yml \
        -f deploy/docker-compose.https.yml --env-file deploy/.env "$@"
}
demo config --quiet
demo up -d --build --wait
demo ps
demo exec auth-service vks-auth create-admin --email admin@example.com --display-name "Тестовый администратор"
```

Учётную запись организатора можно зарегистрировать через интерфейс при `AUTH_REGISTRATION_ENABLED=true`, пока стенд доступен только на ПК. Затем верните `AUTH_REGISTRATION_ENABLED=false` и выполните `demo up -d --wait` перед публикацией. Для проверки снаружи войдите с обеими ролями, подключитесь к встрече из двух разных сетей и проверьте видео, звук и обновления панели эмоций после согласия на анализ. Для проверки TURN/UDP используйте клиента с ICE-политикой `relay` и проверьте, что при собранных только `relay`-кандидатах в `chrome://webrtc-internals` растут счётчики входящего аудио и декодированных кадров. Для сетей, где разрешён только TLS на `443/TCP`, нужна отдельная настройка TURN/TLS по схеме в [архитектуре развертывания](../docs/architecture/06-deployment.md#62-доменные-имена-и-tls).

### Доступ через Funnel при CGNAT

Tailscale Funnel публикует HTTPS, WSS и TURN/TLS через исходящее соединение. Тестировщик открывает обычную ссылку в браузере. Для подключения узла нужна авторизация в Tailscale и разрешение Funnel в его настройках. Включайте Funnel только для стенда с выключенной открытой регистрацией.

```bash
docker volume create vks-demo_funnel-state
funnel_demo() {
    docker compose -p vks-demo -f deploy/docker-compose.yml \
        -f deploy/docker-compose.https.yml -f deploy/docker-compose.funnel.yml \
        --env-file deploy/.env "$@"
}
funnel_demo up -d funnel-proxy
docker logs vks-demo-funnel
```

После входа возьмите DNS-имя узла из `docker exec vks-demo-funnel tailscale status --json`, поле `Self.DNSName` без завершающей точки. Укажите его вместо `<имя>` в настройках запуска. Сохраняйте локальный LAN IPv4 в `LIVEKIT_NODE_IP`, чтобы SFU мог связаться со встроенным TURN через опубликованный диапазон relay-портов.

```dotenv
PUBLIC_BASE_URL=https://<имя>:8443
LIVEKIT_PUBLIC_URL=wss://<имя>:8443
LIVEKIT_TURN_UDP_PORT=0
LIVEKIT_TURN_TLS_PORT=5349
LIVEKIT_TURN_DOMAIN=<имя>
LIVEKIT_TURN_EXTERNAL_TLS=true
AUTH_REGISTRATION_ENABLED=false
```

```bash
funnel_demo up -d --build --wait
funnel_demo exec -T nginx nginx -s reload
docker exec vks-demo-funnel tailscale funnel --bg --https=8443 http://127.0.0.1:8080
docker exec vks-demo-funnel tailscale funnel --bg --tls-terminated-tcp=443 tcp://127.0.0.1:5349
docker exec vks-demo-funnel tailscale funnel status
```

Ссылка тестировщику — `https://<имя>:8443`. Для проверки видео откройте её из другой сети и войдите во встречу. Отключить публикацию можно командой `docker exec vks-demo-funnel tailscale funnel reset`.

## Локальная разработка

```bash
docker compose -f deploy/docker-compose.dev.yml up -d --wait   # все сервисы
docker compose -f deploy/docker-compose.dev.yml up -d --wait postgres redis   # только БД и Redis
docker compose -f deploy/docker-compose.dev.yml down            # остановить, данные сохраняются в томе pgdata
docker compose -f deploy/docker-compose.dev.yml down -v         # удалить и том: init-скрипт выполнится заново
```

| Роль | Схема | Пароль по умолчанию | `DATABASE_URL` сервиса |
|---|---|---|---|
| `auth_svc` | `auth` | `auth-dev-password` | `postgresql+asyncpg://auth_svc:auth-dev-password@localhost:5432/vks` |
| `meeting_svc` | `meeting` | `meeting-dev-password` | `postgresql+asyncpg://meeting_svc:meeting-dev-password@localhost:5432/vks` |
| `analytics_svc` | `analytics` | `analytics-dev-password` | `postgresql+asyncpg://analytics_svc:analytics-dev-password@localhost:5432/vks` |

Init-скрипт выполняется только на пустом томе: после изменения `postgres/init/` или паролей том пересоздается
(`down -v`).

## Сервисы и адреса

| Сервис | Адрес с хоста | Назначение |
|---|---|---|
| `postgres` | `127.0.0.1:5432` | БД, по схеме на сервис |
| `redis` | `127.0.0.1:6379` | Служебные ключи (пароль `redis-dev-password`) |
| `kafka` | `localhost:9092` (из контейнеров – `kafka:19092`) | Шина событий; топики создает `kafka-init`, автосоздание выключено |
| `kafka-ui` | <http://127.0.0.1:8090> | Просмотр топиков и сообщений |
| `livekit` | `ws://localhost:7880` (сигнализация и Server API), 7881/tcp, 7882/udp, 3478/udp | Медиасервер; сеть хоста |

## LiveKit

Ключи API – `LIVEKIT_API_KEY` и `LIVEKIT_API_SECRET` (по умолчанию `devkey` и
`dev-secret-change-me-0123456789abcdef`). Сервер получает их переменной `LIVEKIT_KEYS`, в YAML они не хранятся.
Те же значения задаются meeting-service: токены, которые он выпускает, LiveKit проверяет этим секретом.

Проверка со второго компьютера в локальной сети: `LIVEKIT_NODE_IP=<IP этого компьютера в LAN>` в `deploy/.env`,
адрес сервера на странице – `ws://<IP>:7880`. Камера в браузере доступна только в безопасном контексте
(`https://` или `localhost`).

e2e-тесты фронтенда (`pnpm test:e2e:livekit`) по умолчанию рассчитаны на `livekit-server --dev` (`devkey` /
`secret`); с этим LiveKit они запускаются с теми же ключами:

```bash
LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=dev-secret-change-me-0123456789abcdef pnpm test:e2e:livekit
```

## Kafka

Топики, число партиций и срок хранения – в `kafka/topics.yaml` (повторяет [events.md](../docs/api/events.md#топики)).
`kafka-init` выполняется при каждом `up`, создает недостающие топики и приводит `retention.ms` к описанному; число
партиций только растет.

```bash
docker compose -f deploy/docker-compose.dev.yml logs kafka-init   # какие топики созданы
```


## Monitoring для локального полного стенда (EMO-103)

Linux: `docker compose -f deploy/docker-compose.dev.yml -f deploy/docker-compose.monitoring.yml --profile monitoring up -d`.
Prometheus — http://localhost:9090, Grafana — http://localhost:3000 (анонимный доступ только на loopback),
kafka-exporter — 127.0.0.1:9308. Datasource и dashboard backend добавляются автоматически.
Backend-сервисы на хосте предоставляют `/metrics`; LiveKit — :6789. Этот override предназначен для
локального dev-стенда; production-адреса и аутентификацию мониторинга нужно настроить отдельно.
Показатели: HTTP latency/коды ответов, результаты/длительность фоновых задач, Kafka consumer lag и LiveKit.
Полный протокол и воспроизведение: [спринт 6](../docs/testing/sprint6-backend-status.md).
