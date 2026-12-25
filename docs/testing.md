# Verification / Проверка

Run `node test.cjs` with Node.js 20+ from the repository root. Tests use temporary directories, ephemeral loopback ports and simulated Figma data. They do not need an open design or a personal access token. The optional UI test uses Playwright. Run `node test/panel.cjs` separately. It checks both interface languages, the light and dark themes, pausing, timeouts and the deletion dialog against a simulated host.

Запусти `node test.cjs` в корне репозитория с Node.js 20+. Набор тестов использует временные папки, свободные локальные порты и имитацию API Figma. Файл дизайна и личный токен не требуются. Дополнительная проверка `node test/panel.cjs` с Playwright охватывает оба языка и темы, паузу, тайм-ауты и подтверждение удаления.

## Desktop smoke test / Проверка в редакторе

Use a disposable Figma Design file. Do not test removal on your working design. Check one action at a time and inspect changes.

Для повторной проверки возьми временный файл Figma Design. Выполняй по одному действию и проверяй результат. Удаление проверяй только на созданном тестовом слое.

1. Check the name and page returned by `status`. Toggle write access off and ensure creation fails. / Проверь файл и страницу. Убедись, что создание запрещено при отключённой записи.
2. Allow writes, create a component with a text layer and an instance. Override the instance label. / Разреши запись, создай компонент с подписью и экземпляр, поменяй подпись экземпляра.
3. Define a Boolean property, bind it to a sublayer and change it on the instance. Clone the master twice and combine three variants. / Создай логическое свойство, свяжи его со слоем и поменяй на экземпляре. Продублируй главный компонент дважды и собери три варианта.
4. Import a short SVG path, style part of the text, append a back action and export PNG and JPG. / Добавь SVG, оформи часть текста, добавь возврат в прототипе и проверь PNG и JPG.
5. Turn on deletion. Decline one request, then approve only the test frame. Verify the page again. / Включи удаление. Отклони первый запрос, затем подтверди только тестовый фрейм. Сверь страницу повторно.

The initial Windows desktop check covered page and file identity, an original text layer, components, instance overrides, properties, cloning, three variants, SVG import, font lookup, range formatting, a prototype reaction, PNG/JPG export and a confirmed test-frame removal. Resource edits, other platforms and full coverage of layer properties require separate checks.

В Windows проверены соединение с редактором, правка исходного текста, компоненты, правки экземпляра, свойства, копирование, три варианта, импорт SVG, поиск шрифтов, оформление фрагмента текста, реакция в прототипе, PNG/JPG и подтверждённое удаление тестового фрейма. Изменения ресурсов файла, другие ОС и полный перебор свойств слоёв требуют отдельной проверки.
