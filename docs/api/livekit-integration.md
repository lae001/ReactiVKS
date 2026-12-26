# Интеграция с LiveKit

Вся зависимость от LiveKit сосредоточена в двух адаптерах: `LiveKitGateway` (meeting-service) и транспортном слое
emotion-ml-service. Клиентская часть использует официальный SDK.

## Соответствие понятий

| Система | LiveKit |
|---|---|
| Встреча `meetings.id` | Комната `room.name` |
| Участник `participants.id` | `identity = p_<participant_id>` |
| Отображаемое имя | `name` |
| Роль, согласие | Атрибуты участника `vks.role`, `vks.consent` |
| ML-агент | Агент `emotion-agent` (LiveKit Agents), атрибут `vks.kind = agent` |
| Чат | Текстовые потоки / data-сообщения, тема `lk.chat` |

## Атрибуты участника

| Атрибут | Значения | Кто устанавливает |
|---|---|---|
| `vks.role` | `organizer` \| `guest` | meeting-service (в токене) |
| `vks.consent` | `granted` \| `denied` \| `revoked` \| `not_required` | meeting-service (в токене, затем `UpdateParticipant`) |
| `vks.kind` | `human` \| `agent` | meeting-service / агент |

Участники не могут менять собственные атрибуты (`canUpdateOwnMetadata = false`).

## Темы данных

Клиент передает данные между участниками комнаты без участия бэкенда; права (`canPublishData`) есть у всех токенов
meeting-service.

| Тема | Назначение | Формат | Доставка |
|---|---|---|---|
| `lk.chat` | Чат ([ADR-008](../adr/ADR-008-chat-via-livekit-data.md)) | текстовый поток LiveKit | с гарантией |
| `vks.chat.sync` | Синхронизация истории чата при входе участника ([ADR-008](../adr/ADR-008-chat-via-livekit-data.md)) | JSON `{"v": 1, "type": "history_request"}` и `{"v": 1, "type": "history", "part", "parts", "messages": [{id, from, name, text, at}]}`; до 50 сообщений, часть ≤ ~12 КБ | с гарантией |
| `vks.reaction` | Реакция-эмодзи участника | JSON `{"v": 1, "emoji": "👍"}`, эмодзи только из списка 👍 ❤️ 😂 😮 👏 🎉 | без гарантии (`reliable: false`) |

Автор сообщения `lk.chat` определяется по `identity` отправителя текстового потока LiveKit.
Если сообщение пришло до обновления списка участников, клиент подставляет имя из LiveKit
после появления автора в списке. Формат сообщений не меняется.

Запрос `vks.chat.sync` отправляется при входе. Если в комнате есть другие участники и ответ
не пришёл, клиент один раз повторяет запрос через 5,3 секунды. Интервал учитывает ограничение
в один запрос за 5 секунд и задержку ответа до 300 мс. Переписка остаётся у клиентов.

При обновлении вкладки клиент может добавить к `history_request` поле `lastSent`
в формате одного элемента `messages`. Это последнее отправленное из этой вкладки
сообщение возрастом до 120 секунд. Его идентификатор хранится в `sessionStorage`
вместе с историей встречи и очищается по тем же правилам. Если запрос превышает
12 КиБ, поле пропускается. Старые клиенты игнорируют дополнительное поле.
Получатель проверяет формат, время и совпадение `from` с отправителем LiveKit,
берёт имя из LiveKit и объединяет текст с историей по `id` без уведомления.
Это помогает при перезагрузке до доставки текста. Подтверждения прочтения нет.

Получатель реакции доверяет только участнику LiveKit, приславшему данные (имя берется из него, а не из тела),
проверяет тему, версию и эмодзи по белому списку, остальное молча отбрасывает и принимает от одного участника не чаще
одной реакции в секунду и не больше пяти за 10 секунд. Реакции не сохраняются нигде.

## Токен доступа участника

```json
{
  "iss": "<LIVEKIT_API_KEY>",
  "sub": "p_0192…",
  "name": "Анна",
  "exp": "<+6 ч>",
  "video": {"room": "0192…", "roomJoin": true, "canPublish": true, "canSubscribe": true,
            "canPublishData": true, "canUpdateOwnMetadata": false,
            "canPublishSources": ["camera", "microphone", "screen_share", "screen_share_audio"]},
  "attributes": {"vks.role": "guest", "vks.consent": "granted", "vks.kind": "human"}
}
```

## Вызовы Server API (meeting-service → LiveKit)

| Операция | Когда |
|---|---|
| `CreateRoom(name, empty_timeout=300, departure_timeout=20, max_participants=11)` | Первый вход организатора |
| `CreateRoom(agents=[{agent_name: "emotion-agent", metadata: "{\"fps\": 3}"}])` | Диспетчеризация при создании комнаты с анализом. В `fps` передается настройка встречи |
| `UpdateParticipant(room, identity, attributes)` | Изменение согласия |
| `GetParticipant(room, identity)`, `MutePublishedTrack(room, identity, track_sid, muted=true)` | Модерация (выключить микрофон/камеру): все невыключенные треки вида `audio` или `video` |
| `RemoveParticipant(room, identity)` | Модерация (удалить); повторный вход того же участника блокируется флагом в БД |
| `DeleteRoom(room)` | Завершение встречи организатором |
| `ListRooms`, `ListParticipants` | `/admin/health`, `/admin/meetings`, сверка состояния |

## Вебхуки (LiveKit → meeting-service)

Адрес: `http://meeting-service:8002/webhooks/livekit` (внутренняя сеть). Проверка подписи – `WebhookReceiver` SDK
(JWT ключом API с SHA-256 тела; не та подпись – `401`). Каждый вебхук обрабатывается один раз: `event.id` отмечается в
`processed_webhooks` в той же транзакции, что и его эффект. Прочие события принимаются (`204`) и пропускаются.

| Событие | Обработка |
|---|---|
| `participant_joined` | `first_joined_at`, `last_joined_at`, событие `participant.joined` (для агента – игнорируется) |
| `participant_left` | `last_left_at`, событие `participant.left`: `reason` – `left` (вышел сам), `removed` (удален организатором), иначе `disconnected` |
| `room_finished` | Если встреча `active` – перевод в `ended` (`reason = empty_timeout`), событие `meeting.ended` |
| `track_published` | Не используется в MVP (ML получает события напрямую из комнаты) |

## Конфигурация LiveKit (`deploy/livekit/livekit.yaml`, основное)

```yaml
port: 7880
rtc:
  tcp_port: 7881
  udp_port: 7882          # мультиплексированный UDP-порт
  use_external_ip: true
turn:
  enabled: true
  domain: turn.<домен>
  udp_port: 3478
  tls_port: 5349          # доступен снаружи через Nginx stream на 443
  external_tls: true      # TLS терминируется Nginx
keys:
  <LIVEKIT_API_KEY>: <LIVEKIT_API_SECRET>
webhook:
  api_key: <LIVEKIT_API_KEY>
  urls: ["http://127.0.0.1:8002/webhooks/livekit"]
room:
  empty_timeout: 300
  max_participants: 11
logging:
  level: info
```

Точные ключи конфигурации сверяются с версией LiveKit, выбранной на спайке 1.

## Замена медиасервера

При замене LiveKit (например, на mediasoup) переписываются: `LiveKitGateway`, транспорт ML-сервиса (получение
кадров и событий участников), комната во frontend. Контракты `meeting.events`, `emotion.samples`, REST и WebSocket
остаются без изменений.
