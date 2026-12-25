# FF_MCP

**Figma_Free_MCP** · [Русский](#русский) · [English setup](docs/INSTALL.en.md) · [Подключение на русском](docs/INSTALL.ru.md)

![FF_MCP in Figma Desktop](docs/cover.webp)

Control the open Figma Design page from a local MCP client such as Codex or ChatGPT Desktop. Create components and variants, edit existing layers, inspect styles and export assets. Your plugin panel shows the connected file, page and permissions.

## Install with a prompt

Copy this into an assistant that can run commands on the same computer as Figma Desktop. It will ask what it may do. If the assistant cannot operate the desktop, you’ll need to import the generated manifest yourself. A browser-only chat cannot set up a local server by itself.

```text
Install FF_MCP from https://github.com/acedia993-dev/Figma_Free_MCP (main) using docs/INSTALL.en.md. Check local access, Node.js 20+ and Figma Desktop. Before installing, ask me a short multiple-choice quiz and wait for my answers. Ask about new layers, existing layers, styles and variables, and deletion with confirmation. Separately ask about editing Codex config and which actions may run without prompts. Use --codex and --trust only with explicit consent. Download and review the code, then apply only my choices. Preserve my settings. Never request or display keys. Import the plugin in Figma or explain the remaining step. Check status without edits and report what you actually verified.
```

**Check the connection** by asking “Run FF_MCP status and report only the file, page and permissions. Do not edit anything.”

For manual setup, updates and troubleshooting, see the [English guide](docs/INSTALL.en.md).

## Русский

FF_MCP связывает открытую страницу Figma Design с локальным MCP-клиентом, например ChatGPT Desktop или Codex. Можно попросить ассистента собрать набор кнопок из готовой карточки, перевести текст в экземпляре, найти все заголовки или экспортировать выбранный фрейм.

### Установка одним промптом

Скопируй текст в ассистента с доступом к файлам и терминалу на компьютере с Figma Desktop. Он задаст вопросы о правах. Если у ассистента нет управления рабочим столом, останется вручную импортировать подготовленный манифест. Обычный чат в браузере сам установить локальный сервер не сможет.

```text
Установи FF_MCP из https://github.com/acedia993-dev/Figma_Free_MCP (main) по docs/INSTALL.ru.md. Проверь локальный доступ, Node.js 20+ и Figma Desktop. Перед установкой задай мини-квиз с вариантами и дождись ответов. Уточни, можно ли создавать слои, менять существующие, работать со стилями и переменными, удалять с подтверждением. Отдельно спроси про запись в конфиг Codex и какие действия разрешить без запроса. Без явного согласия не добавляй --codex или --trust. Скачай и проверь код, примени только выбранные права. Сохрани старые настройки, не запрашивай и не показывай ключи. Импортируй плагин в Figma или подскажи оставшийся шаг. Проверь status без правок и сообщи, что реально заработало.
```

**Проверь подключение** сообщением «Вызови FF_MCP status и покажи только имя файла, страницу и разрешения. Ничего не меняй».

В [инструкции на русском](docs/INSTALL.ru.md) описаны ручная установка, обновление и решение проблем.

## Permissions / Доступ

| Switch | English | Русский |
|---|---|---|
| Read | Active page, selection, exports and the file’s local style and variable catalog while connected | Открытая страница, выделение, экспорт и каталог местных стилей и переменных файла |
| Write | Create and edit layers made by FF_MCP | Создавать и менять слои FF_MCP |
| Existing | Allow changes to original layers and components | Править исходные слои и компоненты |
| Resources | Change styles and variables used across the file | Менять стили и переменные, общие для всего файла |
| Delete | Confirm a specific layer and its children inside Figma. No response cancels the request | Подтвердить удаление конкретного слоя и его содержимого в Figma. Без ответа запрос отменяется |

Pause closes the current session and resets elevated access until you choose it again. Reopening the plugin restores the installer choices. Reopen after switching pages. Editing a shared main component, style or variable can affect other pages. After a timeout, inspect the current state before retrying. Figma’s undo history is available for document edits.

Пауза завершает текущий сеанс и сбрасывает расширенные права. При новом запуске плагин берёт настройки установщика. При смене страницы открой плагин заново. Изменения главного компонента, общего стиля или переменной могут затронуть другие страницы. Если запрос завис, сначала проверь результат. Для отмены правок доступна история Figma.

## Tools / Команды

| Guide | MCP tools |
|---|---|
| [Layers and layout · Слои и вёрстка](docs/scene.md) | `status`, `inspect`, `create`, `append`, `update`, `export_png` |
| [Components, export and interactions · Компоненты, экспорт и связи](docs/actions.md) | `query`, `view`, `arrange`, `component`, `design`, `prototype`, `export_asset`, `remove` |
| [Local design tokens · Стили и переменные](docs/resources.md) | `catalog`, `resource` |

## Requirements and privacy / Условия и данные

- Figma Desktop, editable Figma Design file, Node.js 20+ and a local stdio MCP client. No runtime npm dependencies or Figma API token. FF_MCP itself is free. Your Figma and AI client plan limits still apply.
- The broker listens on `127.0.0.1:17174`. Clients receive the design data they request and may share it with their model provider. Keep the generated `.local/` directory private, including its HTML. Only use trusted local applications.
- Нужны Figma Desktop, доступ к редактированию файла Figma Design, Node.js 20+ и локальный клиент MCP с поддержкой stdio. Плагин бесплатный. Лимиты Figma и условия доступа к ИИ остаются в силе.
- Сервер слушает только локальный адрес. Клиент получает запрошенные данные макета и может передать их модели. Не публикуй папку `.local/`, включая HTML. Подключай только доверенные приложения.
- Independent community project · Независимый проект. [Figma Plugin API](https://developers.figma.com/docs/plugins/) · [ChatGPT & Codex MCP](https://developers.openai.com/codex/mcp/)

## Development / Разработка

```sh
node test.cjs
node setup.cjs --build-only
```

The optional UI suite uses Playwright and Chromium. Run `node test/panel.cjs` with Playwright available and set `CHROME_PATH` for a custom browser. See [test coverage / проверки](docs/testing.md).
