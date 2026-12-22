# Storefront declaration for authors and agents

The root file `1sell.storefront.json` describes one release for the
[GitSell.tech storefront card](https://gitsell.tech/catalog/msrv-1sell/1sell-storefront/).
Keep its release and all five pairs of disclosure texts in sync with the
published card. An import can populate a supplier draft for review. The
declaration itself grants no verification badge, deployment access or
commercial permissions.

1. Use the exact release identity. For this application it is
   `1sell-storefront` at `0.1.0`, matching `package.json`. The built-in
   template `starter-basic` has its own identity in the 1sell registry.
   A transfer to that registry requires a valid, exact registry ID and
   version. Keep the GitSell identity in this file.
2. Write a flat UTF-8 JSON object at the repository root, up to 64 KiB.
   Include integer `schema_version` set to `1`, the ID and version,
   JSON booleans for `saas`, `self_hosted` and `ai_ready`, and one
   `storage` value from `core_only`, `external` or `unknown`.
   Every text field has exactly `ru` and `en`, with 1–1,200 characters
   of plain text each. Keep `verified` out of the file. Use unique keys,
   ordinary prose and the safe-text rules of the
   [1sell registry](https://github.com/msrv-1sell/1sell-registry/blob/main/validate_storefront_policies.py).
   Keep markup, links, domain names, credentials and shop data out of the texts.
3. Describe any additional storefront data in `additional_data`. State
   which shop data survives, what stops appearing and what may be removed
   in `on_switch` and `on_expiry`. Use `retention` for who manages
   deletion and when it may happen. Describe implemented ways to obtain a
   copy before losing access in `export_instructions`. Mark unknown terms
   as unknown and state when there is no storefront export.
4. An agent should check the repository and its release documentation,
   draft both languages and show the author the proposed changes. The
   author confirms the claims and checks them against the public card
   before publishing. Report the exact commit SHA when handing the file
   to the person importing the declaration.

Run the standalone repository check on Node.js 24:

```bash
npm test -- --runTestsByPath __tests__/storefront-manifest.spec.ts
```

This check uses the repository files. The [1sell registry](https://github.com/msrv-1sell/1sell-registry)
provides the canonical schema and `validate_storefront_manifest.py`.
Verify public-card parity separately against the
[GitSell.tech public API](https://gitsell.tech/api/tech-repositories/msrv-1sell/1sell-storefront).
Compare the file with the API's `storefront_policy` object after removing
`schema_version` from the file and `verified` from the API object.

## Кратко по-русски

Заполняйте файл по фактам конкретной версии и сверяйте оба языка с
карточкой GitSell.tech. Укажите, что сохранится при смене витрины и
окончании доступа, что перестанет отображаться, кто и когда может удалить
данные и как выгрузить их заранее. Неизвестные правила и отсутствие
выгрузки указывайте прямо. Проверьте файл командой выше и передайте на
импорт ссылку на коммит. Публикацию подтверждает поставщик.
