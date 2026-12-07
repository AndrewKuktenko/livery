import { action, actions, box, h1, p, wrap } from "../content.ts";
import type { Page } from "../layout.ts";

export const notFound: Page = {
  path: "/404.html",
  title: "No such page | Livery",
  description:
    "This address has no page on liverymail.com. Start again from the home page or the documentation.",
  body: wrap(
    "header",
    { class: "page-head" },
    box(
      "inner",
      h1("There's no page at this address"),
      p("It may have moved. The home page and the documentation link to everything.", "lead"),
      actions(
        action("Go to the home page", "/"),
        action("Read the documentation", "/docs/", "secondary"),
      ),
    ),
  ),
};
