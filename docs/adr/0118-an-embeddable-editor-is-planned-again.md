# An embeddable editor is planned again

ADR 0106 removed the embedded editor: platforms no longer mount Livery's editor, and their customers' people sign in to Livery's dashboard. On 2026-11-17 a panel of 100 simulated buyers read the site, and resellers and white-label platforms named that as the reason they wouldn't buy: their customers would sign in to a second product that carries Livery's name. Asked what the site should say, the product owner chose "Embedding planned".

**An editor a platform can put inside its own product is planned, and nothing of it is built or dated.**

- **ADR 0106 still describes the code.** The dashboard is the only editor, every page the API serves says `frame-ancestors 'none'`, and there are no Embed keys, Editor tokens or `/v1/embed/*` routes. This ADR brings none of them back. What a second editor is, and how its people are named and recorded, is decided when it is built, with 0106's two costs in view: a second identity beside Livery's Roles, and every designer feature built twice.
- **The site may say "planned", and no more.** Where a buyer asks whether the editor can sit in their product, the site answers "Not yet", says what happens today, and says an editor to embed is planned with no date (`apps/site/src/pages/home.ts`, `white-label.ts`). It gives no date and describes no way it would work.
- **The site no longer counts the absence as a gain.** "Nothing for you to embed" is gone from the home page. What stays is what is true either way: a platform has no editor to build or maintain.

`apps/site/test/site.test.ts` holds the site to this ("says embedding is planned, not here, and doesn't sell its absence").
