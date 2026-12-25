# FF_MCP · Слои в Figma Design / Figma Design layers

## Как работать

Вызови `status`, проверь имя файла и страницу. Передай полученный `session` во все остальные команды. Через `inspect` посмотри целевой слой до и после записи. Если запрос прерван или ответ потерян, проверь результат вручную или через `inspect` перед повтором. При ошибке изменения могут сохраниться частично. Для отмены используй историю Figma.

Доступ к существующим слоям нужен для правок оригинала, добавления в него и создания экземпляра из старого компонента. Блокировки слоя и его родителей сохраняются. Изменение главного компонента может повлиять на все экземпляры. При работе с экземпляром меняй поля самого экземпляра или укажи уникальные имена текстовых слоёв в `overrides`. Новые локальные стили требуют отдельного разрешения на ресурсы файла.

## Workflow

Call `status` and check the file and page. Use its `session` in subsequent calls. Run `inspect` on the target before and after each write. After a timeout, inspect the result before retrying. An interrupted update can leave partial changes. Use Figma undo if needed.

Enable editing existing layers to modify originals, append to them or instantiate an original component. Locked layers and ancestors remain protected. Changes to a main component can affect all its instances. Edit an instance at its root and target uniquely named text layers with `overrides`. Creating local styles requires separate file resource permission.

## Команды / Calls

| Tool | Arguments |
| --- | --- |
| `status` | `{}` |
| `inspect` | `session, id, depth?` (0–10, default 2) |
| `export_png` | `session, id, scale?` (0.01–4, up to 12 MP and 4 MiB) |
| `create` | `session, spec` (omit `x` for placement on the right) |
| `append` | `session, id, spec` (parent `FRAME`, `COMPONENT`, `GROUP` or `SECTION`) |
| `update` | `session, id, props` (changed fields only, omit `type`, `children` and `componentId`) |

### Пример компонента / Example component

Use the following object as `spec` for `create`. Передай этот объект в `spec` команды `create`.

```json
{
  "type": "COMPONENT",
  "name": "Action",
  "width": 180,
  "height": 48,
  "layout": "HORIZONTAL",
  "primaryAlign": "CENTER",
  "counterAlign": "CENTER",
  "radius": 12,
  "fill": {
    "type": "GRADIENT_LINEAR",
    "stops": [
      { "position": 0, "color": "#2C39B1" },
      { "position": 1, "color": "#6F2DBD" }
    ]
  },
  "effects": [
    { "type": "DROP_SHADOW", "radius": 10, "x": 0, "y": 4, "color": "#00000024" }
  ],
  "children": [
    { "type": "TEXT", "name": "Label", "text": "Continue", "fontSize": 15, "fill": "#FFF" }
  ]
}
```

Для нового экземпляра подставь в `componentId` реальный ID из ответа. For a new instance replace `1:23` with the returned component ID.

```json
{ "type": "INSTANCE", "componentId": "1:23", "overrides": { "Label": "Продолжить" } }
```

Чтобы обновить экземпляр, передай его ID и следующий объект `props`. To edit the instance, supply its ID and these `props`.

```json
{ "opacity": 0.9, "overrides": { "Label": "Готово" } }
```

## Поля / Fields

Each `spec` must include `type`. A request can contain up to 400 nodes, including expanded instance contents, and at most 12 levels below the root. Use only fields supported by the node type. Все размеры даны в пикселях, если не указано иное. Dimensions are in pixels unless stated otherwise.

| Purpose | Supported fields |
| --- | --- |
| Types | `FRAME`, `COMPONENT`, `INSTANCE`, `RECTANGLE`, `ELLIPSE`, `LINE`, `TEXT`, `POLYGON`, `STAR`, `VECTOR`, `SECTION`, `SLICE`. A frame, component or section can hold `children`. Groups, component sets and Boolean operations also accept updates. |
| Geometry | `name`, `visible`, `x`, `y`, `width`, `height`, `rotation` in degrees (−180…180), `opacity` (0…1), `blendMode`, `constraints` with `horizontal` and `vertical` (`MIN`, `CENTER`, `MAX`, `STRETCH`, `SCALE`). |
| Shape | `radius` or four radii clockwise from top left, `cornerSmoothing`, `pointCount`, star `innerRadius`, ellipse `arcData` with `startingAngle`, `endingAngle` in radians and `innerRadius` (0…1). |
| Vectors | `vectorPaths` is an array of objects with absolute `data` commands (`M L Q C Z`) and optional `windingRule` (`NONZERO`, `EVENODD`, `NONE`). |
| Paint | `fill` and `stroke` accept `none`, hex (`#RGB`, `#RRGGBB`, `#RRGGBBAA`), a gradient object, or an array of up to 12 paints. Gradient types include `GRADIENT_LINEAR`, `GRADIENT_RADIAL`, `GRADIENT_ANGULAR` and `GRADIENT_DIAMOND`. Supply 2–32 ordered `stops` and optionally a 2×3 `transform`. |
| Image | Use a base64 PNG or JPEG as `image` in place of `fill`. Optional `imageMode` is `FILL` or `FIT`. |
| Outline | `strokeWidth`, `strokeAlign`, `strokeCap`, `strokeJoin`, `dashPattern`. A `LINE` uses stroke with height 0. |
| Effects | `effects` takes up to 16 entries. Use `LAYER_BLUR` or `BACKGROUND_BLUR` with `radius`, or `DROP_SHADOW` and `INNER_SHADOW` with `radius`, optional hex `color`, `x`, `y`, `blendMode`, `spread` where supported. Use an empty array to clear effects. |
| Auto layout | `layout` (`HORIZONTAL`, `VERTICAL`, `GRID`, `NONE`), `padding` (number or top/right/bottom/left), `clip`, `gap`, `primaryAlign`, `counterAlign`, `strokesIncludedInLayout`, `itemReverseZIndex`. Horizontal wrapping uses `wrap: true` and optional `counterGap`. |
| Grid | `gridRowCount`, `gridColumnCount`, `gridRowGap`, `gridColumnGap`. Provide enough cells for the children. |
| Sizing | `sizingHorizontal`, `sizingVertical` (`FIXED`, `HUG`, `FILL`), `layoutPositioning` (`AUTO`, `ABSOLUTE`), `minWidth`, `minHeight`, `maxWidth`, `maxHeight`. Use `null` to clear a bound. |
| Text | `text`, `fontFamily`, `fontStyle`, `fontSize`, `lineHeight`, `letterSpacing`, `align`, `alignVertical`, `textCase`, `textDecoration`, `paragraphSpacing`, `paragraphIndent`, `textAutoResize`. Use installed font names and exact styles. A whole-text replacement can affect mixed formatting. |
| Styles | `fillStyle` and `textStyle` use local names. Existing definitions win. For new styles supply paint or typography. Duplicate style names need disambiguation in Figma. |

The inspection response summarizes the current state and may truncate long text, vector data or large subtrees. Read individual children by ID for additional detail. It is not a reusable creation spec.

Ответ `inspect` описывает состояние слоя. Для больших деревьев, длинного текста и сложных векторов часть данных может быть сокращена. Проверяй дочерние слои отдельно по ID.
