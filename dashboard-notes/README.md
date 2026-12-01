# Dashboard UX Notes

The frontend is a dependency-free, single-page application. It uses same-origin JSON requests and never stores credentials in localStorage. User-visible content is inserted using DOM `textContent`, not `innerHTML`.

The Research records view intentionally states that structured auto-extraction is not implemented yet. Reports are persisted as assistant chat messages and task results until a later milestone adds explicit record extraction/validation.
