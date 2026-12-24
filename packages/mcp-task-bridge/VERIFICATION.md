# Проверка 2026-11-17

## Установка

- DSH Desktop 0.2.2-rc.3.
- Bundle @local/mcp-task-bridge 1.0.0 установлен через plugin_manager; `application: applied`, `warnings: []`.
- Live Config Inspect подтвердил `include:local-mcp-task-bridge`, schema и установленный packageDir.
- Оба новых инструмента появились в текущей сессии без перезапуска: `mcp_task_tools`, `mcp_task_start`.
- Проверены установленные локализации EN/RU, exports, README, icon.svg и runtime-файлы. SVG распарсен как XML. Карточку и иконку в GUI визуально не проверяли: управление браузером недоступно. Отдельный сервер или подменный UI не запускались.

## Автоматические тесты

55/55 PASS: `node --test test/*.test.js` встроенным управляемым Node.

Покрыты: протокольные stdio/HTTP-функции SDK, pagination/cycles, read-only BM25 metadata fallback, allowlists, JSON Schema input/output, taskId bounds, input/output cache collision, inline task-optional response, notifications/lost wakeup, отмена, тайм-ауты, обрыв транспорта без повторного запуска, scrubbing/redaction, bounded output, notification-storm throttling, admission до side effects, exact owner fence, pause, штатные job controls, fallback wake и подавление дублирования.

Локальные фикстуры тестов не используют SSH. UX/reliability review выполнен отдельным агентом; подтверждённые дефекты (quiet wake fallback, bounded JSON escaping, throttling уведомлений) исправлены до установки. Финальные runtime-файлы просмотрены интегратором.

## Живой SSH и DSH

Проверка SSH handshake существующим MCP ssh: хост-пример `node.example` (в вашей установке — имя из `hosts.toml`), Pageant authentication, pinned host key подтверждён. Операторские правила соблюдены: пользователь `<user>`, без sudo и изменения аутентификации.

1. Прямая проверка настоящего MCP Tasks на новом изолированном соединении: `taskId=60015c9b-af5d-4184-afb8-088a2b0b1fd9`. Команда только printf; статус completed, exit_code=0, ожидаемая строка получена.
2. После установки в текущем DSH: `job_id=mcp-task-f5bb1ebed5a9400a`, `taskId=88682e7c-4fbf-4e8d-8234-e998a668a135`. pause=false, completed, exit_code=0. DSH автоматически доставил результат в занятую сессию. job_output затем собран.
3. Финальный end-to-end idle wake: `job_id=mcp-task-d85004ebf116437b`, `taskId=5f9456ec-908e-44e2-878c-7ca283c7e850`. Вызов mcp_task_start с pause=true завершил текущий ход. Активная persisted goal была завершена до этого теста, поэтому goal continuation не мог быть триггером. После завершения MCP Task DSH сам доставил сообщение и возобновил беседу. Вывод `mcp-task-idle-wakeup-ok`, exit_code=0, timed_out=false. job_output собран.

Удалённые команды — только printf, без изменения файлов и настроек. Штатная строка SSH-плагина не менялась. Задания расписания не создавались. Новое соединение моста отдельно pin-ит ssh_exec_run_streaming для корректной FastMCP Docket task registration.

## Честные ограничения

Legacy Tasks 2025-11-25; не новое расширение io.modelcontextprotocol/tasks. Отдельное соединение на операцию. Ожидание не восстанавливается после закрытия DSH, уничтожения владельца или выгрузки плагина. Отмена кооперативная. Богатый контент/интерактивный ввод не поддерживаются. Командные exit_code и timed_out необходимо проверять отдельно от протокольного completed. Live отмена и recovery после перезапуска не проверялись; restart recovery не реализован.
