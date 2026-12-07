/**
 * Images bound to the Brand (`THEME_IMAGES`, spec #50 "a colour or image on any Element can be
 * Brand"): an image's picture or a section's background image that says `theme.logoUrl` is the
 * Theme's logo at each publish.
 */
import { elementOfSlot, isThemeImage, type Element } from "@livery/contract";
import type { Draft } from "./compile.ts";
import { DEFAULT_THEME } from "./defaults.ts";

/**
 * `draft` with each image and section background bound to the Brand's logo given the Theme's
 * logo, before anything checks its address. With no logo in the Theme, a bound image is left
 * out (with its alt text) and a bound background is none, so an email never shows a broken one.
 */
export function withThemeImages(draft: Draft): Draft {
  const logo = (draft.theme["logoUrl"] ?? DEFAULT_THEME.logoUrl).trim();
  return {
    ...draft,
    templates: draft.templates.map((template) => {
      if (!template.design) return template;
      const dropped = new Set<string>();
      const bind = (elements: readonly Element[]): Element[] =>
        elements.flatMap((element): Element[] => {
          if (element.type === "image" && isThemeImage(element.src)) {
            if (logo !== "") return [{ ...element, src: logo }];
            dropped.add(element.id);
            return [];
          }
          if (element.type === "section") {
            const { backgroundImage, ...style } = element.style ?? {};
            const bound = isThemeImage(backgroundImage)
              ? { style: logo === "" ? style : { ...style, backgroundImage: logo } }
              : {};
            return [{ ...element, ...bound, children: bind(element.children) }];
          }
          if (element.type === "columns") {
            // Its row's background image, as a section's.
            const { backgroundImage, ...row } = element.style?.row ?? {};
            const bound = isThemeImage(backgroundImage)
              ? {
                  style: {
                    ...element.style,
                    row: logo === "" ? row : { ...row, backgroundImage: logo },
                  },
                }
              : {};
            return [{ ...element, ...bound, children: element.children.map(bind) }];
          }
          if (element.type === "conditional" || element.type === "repeat") {
            return [{ ...element, children: bind(element.children) }];
          }
          return [element];
        });
      const design = { ...template.design, elements: bind(template.design.elements) };
      if (dropped.size === 0) return { ...template, design };
      const slots = Object.fromEntries(
        Object.entries(template.slots).filter(([slot]) => !dropped.has(elementOfSlot(slot) ?? "")),
      );
      return { ...template, design, slots };
    }),
  };
}
