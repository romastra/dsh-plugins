# Резерв строки статуса / Composer status bar spacing

Нижняя панель сохраняет место процента контекста, даже когда DSH скрывает его на время записи. На широкой панели это место остаётся в той же строке, на узкой — на строке переноса. Если процент ещё не был доступен, пустая строка не добавляется. Невидимый резерв недоступен мыши и клавиатуре.

The composer keeps the space of its native context meter while DSH hides the meter during recording. It follows the existing flex wrapping rather than forcing a second line at every width. This add-on does not change the waveform, recording, the draft or the audio route. Disable it in Plugins to restore the previous spacing.

Compatibility: DSH `>=0.3.0-rc.1 <0.4.0` and the native composer dock with its context anchor. The voice bundle can remain on the exact 1.2.2 release.

## DSH 0.3.0-rc.4 — 1.1.1

Версия **1.1.1** расширяет `engines.dsh` до `>=0.3.0-rc.1 <0.4.0`. Изменений API не требуется: код не менялся, синхронизирована только version-константа Inspect status (`1.1.1`). Проверка: `node --check client.js` и `node --check index.js`; автотестов в пакете нет, они не запускались.

## DSH 0.3.0

Версия 1.1.0 объявляет DSH **0.3.0-rc.1** (`engines.dsh: "0.3.0-rc.1"`). Код не менялся.

**Что изменилось в DSH 0.3.0.** В composer появился inline-слот `conversation.input.placeholder` (`kind: 'chain'`, `inline: true`), а слот `conversation.composer.dock` остался list/session. Якоря резерва сохранились: `[data-composer-dock]` — тот же контейнер, родной `ContextMeter` по-прежнему его прямой ребёнок с inline `anchorName` (`--dsh-context-…`) и скрывается при `activity`; проекция `contextPressure`, стандартный проп `useProjection` и `@supports (anchor-name: …)` работают как раньше.

**Что проверено.** Сверка по исходникам 0.3.0-rc.1: слот, стандартный проп, проекция и DOM-якоря на месте; собственных реактивных API плагин не использует. Автотестов в пакете нет.

**Что не проверено.** Живой прогон: в изолированном профиле 0.3.0 плагин пропускался из-за `engines`; после правки декларации его загрузка и реальная раскладка (высота строки, перенос на узкой панели, mobile, переключение «запись ⇄ метр») не наблюдались. Это стендовая проверка, а не доказанное поведение.
