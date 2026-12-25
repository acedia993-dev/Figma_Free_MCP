# Styles and variables / Стили и переменные

## English

Call `status` and check the file, page and permissions. Include the current `session` in every call below. Start with `catalog` for IDs, then use `resource` for one action. Read back the result with `catalog` or `inspect` before making the next change.

`catalog` is read-only. Styles, variables and collections belong to the entire Figma file. An edit can affect linked layers on other pages. `resource` requires both **Create and edit new layers** and **Edit file styles and variables**. Enable **Edit existing layers** to change an original resource, add to an original collection or target an original layer. Applying a local style or variable only writes to the selected target on the active page. Locked layers, remote libraries, extended collections and resource deletion are excluded. Figma can limit collections and modes by plan.

## Русский

Начни со `status`. Проверь файл, страницу и доступ. В каждый вызов ниже добавь текущий `session`. Посмотри идентификаторы через `catalog`, затем выполни одно действие через `resource`. Перед следующей правкой проверь результат через `catalog` или `inspect`.

`catalog` работает только на чтение. Стили, переменные и коллекции общие для всего файла. Правка может изменить связанные слои на других страницах. Для `resource` включи **Создавать и менять новые слои** и **Менять стили и переменные файла**. Чтобы менять исходные ресурсы, добавлять переменные в исходную коллекцию или менять исходные слои, включи **Править исходные слои**. При применении стиля или переменной меняется только выбранный слой на активной странице. Заблокированные слои, внешние библиотеки, расширенные коллекции и удаление ресурсов недоступны. Лимиты коллекций и режимов зависят от тарифа Figma.

## Catalog / Каталог

| Field / Поле | English | Русский |
|---|---|---|
| `kind` | `styles` by default, `collections`, `variables`, `fonts` | По умолчанию `styles`. Ещё доступны `collections`, `variables`, `fonts`. |
| `query` | Case-insensitive substring in the name | Подстрока в названии без учёта регистра |
| `limit`, `offset` | 1–100 results, 50 by default. Pass `nextOffset` as the next offset until null. | От 1 до 100 результатов, по умолчанию 50. Передавай `nextOffset` в следующий вызов, пока он не станет null. |
| `id` | Exact local resource details in native Figma format. Search fonts by name. | Данные ресурса по точному ID в формате Figma. Шрифты ищи по названию. |

## Resource actions / Действия

| `action` | Parameters / Параметры | English / Русский |
|---|---|---|
| `style` | `styleType`, `name`, `data` | Create a local style. Add `id` to update its name or data. Создание стиля. Добавь `id` для правки имени или параметров. |
| `applyStyle` | `id`, `styleId`, `field` | Apply to a layer. Применить к слою. Поля `fill`, `stroke`, `text`, `effect`, `grid`. |
| `collection` | `name`, optional `id` | Create, or rename by ID. Создать или переименовать по ID. |
| `mode` | `collectionId`, `name`, optional `modeId` | Add a mode, or rename by ID. Добавить режим или переименовать по ID. |
| `variable` | `name`, `collectionId`, `variableType`, optional `value`, `modeId` | Create a variable. Pass `id` and a new name or value to update. Создать переменную. Для правки передай `id` и новое имя или значение. |
| `bind` | `id`, `field`, `variableId`, optional `index` | Bind to a layer field. Привязать к свойству слоя. |
| `setMode` | `id`, `collectionId`, `modeId` | Set a layer’s explicit mode. Выбрать режим коллекции для слоя. |

## Examples / Примеры

These are separate calls to `resource`. Replace uppercase placeholders with IDs from your own results. `MODE_ID` may be the default mode created with a new collection.

Каждая строка ниже — отдельный вызов `resource`. Замени заглушки реальными ID из ответов. Для `MODE_ID` можно взять режим по умолчанию из новой коллекции.

```jsonl
{"session":"SESSION","action":"style","styleType":"PAINT","name":"Brand/Blue","data":{"paints":["#0D99FF"]}}
{"session":"SESSION","action":"applyStyle","id":"NODE_ID","styleId":"STYLE_ID","field":"fill"}
{"session":"SESSION","action":"style","styleType":"TEXT","name":"Body","data":{"fontFamily":"Inter","fontStyle":"Regular","fontSize":16,"lineHeight":24}}
{"session":"SESSION","action":"style","styleType":"EFFECT","name":"Soft","data":{"effects":[{"type":"DROP_SHADOW","radius":12,"y":4,"color":"#00000026"}]}}
{"session":"SESSION","action":"style","styleType":"GRID","name":"Desktop","data":{"layoutGrids":[{"pattern":"COLUMNS","count":12,"gutterSize":24,"offset":40}]}}
{"session":"SESSION","action":"collection","name":"Theme"}
{"session":"SESSION","action":"mode","collectionId":"COLLECTION_ID","modeId":"MODE_ID","name":"Light"}
{"session":"SESSION","action":"variable","name":"Primary","collectionId":"COLLECTION_ID","variableType":"COLOR","value":"#0D99FF"}
{"session":"SESSION","action":"variable","id":"VAR_ID","modeId":"MODE_ID","value":"#007BE5"}
{"session":"SESSION","action":"variable","name":"Focus","collectionId":"COLLECTION_ID","variableType":"COLOR","value":{"aliasId":"VAR_ID"}}
{"session":"SESSION","action":"bind","id":"NODE_ID","field":"fill","index":0,"variableId":"VAR_ID"}
{"session":"SESSION","action":"setMode","id":"NODE_ID","collectionId":"COLLECTION_ID","modeId":"MODE_ID"}
```

### Input formats / Форматы ввода

- **PAINT** — `paints` accepts hex strings or paint objects, including gradients with ordered `stops`. Поддерживаются HEX-цвета и объекты заливок, включая градиенты с упорядоченными точками `stops`.
- **TEXT** — `fontFamily`, `fontStyle`, `fontSize`, `lineHeight` (px or `AUTO`), `letterSpacing`, `paragraphSpacing`, `paragraphIndent`, `textCase`, `textDecoration`. Font must be available in Figma. Шрифт должен быть доступен в Figma.
- **EFFECT** — `effects` accepts `DROP_SHADOW`, `INNER_SHADOW`, `LAYER_BLUR`, `BACKGROUND_BLUR`. Use `radius`, plus `x`, `y`, `color`, `spread` for shadows. Для размытия укажи радиус, для тени добавь смещение, цвет и расширение.
- **GRID** — `layoutGrids` accepts `GRID` with `sectionSize`, or `ROWS` / `COLUMNS` with `count`. Alignment defaults to `STRETCH`. Для квадратной сетки укажи размер ячейки, для строк или колонок — количество. При выравнивании `MIN`, `MAX` или `CENTER` добавь `sectionSize`.
- **Variables / Переменные** — `COLOR` uses hex, `FLOAT` a number, `BOOLEAN` true or false, `STRING` a string. `{"aliasId":"VAR_ID"}` points to a local variable of the same type. The default mode is used when `modeId` is omitted. Значение задаётся как HEX, число, логическое значение, строка или ссылка на локальную переменную того же типа. Без `modeId` меняется режим по умолчанию.
- **Bindings / Привязки** — `fill` and `stroke` require an existing solid paint, zero-based `index` defaults to 0. Other fields include `visible`, `characters`, `fontSize`, `width`, `height`, `opacity`, `cornerRadius`, `itemSpacing`, `paddingLeft`. Для цвета нужна существующая однотонная заливка или обводка. Индексация с нуля. Остальные свойства зависят от типа слоя.
