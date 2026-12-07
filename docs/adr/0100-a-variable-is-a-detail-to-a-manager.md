# A variable is a detail to a manager

(Superseded in part by ADR 0107: the editor's word is now field, not detail, and the Account can define fields of its own. The reasoning against "personal info", "personalize" and "variable" stands.)

The editor called a Template's variables "personal info" ("Insert personal info", the email's "Personal details"). Most of them aren't personal: an order number, a date, a booking reference, a link, the Workspace's phone. A manager read the button as "the recipient's name" and looked elsewhere for the rest.

**The editor calls a variable a detail.** A text's formatting bar has "Insert a detail" (a chip icon, its menu "Details": this email's details, then the Workspace's, then "Add a detail…"); the subject and preview text have the same button; the email's ⋯ menu opens its "Details"; a Conditional block shows when a "Detail" is filled in. GLOSSARY.md's **Personal detail** is now **Detail**. Developers' docs and code keep variable, schema and sample.

## Considered options

- **"Personalize".** Says what a name does, not what an order number does.
- **"Variable" or `{ }`.** A developer's word and a code symbol, which a manager never sees.
