/**
 * A link whose words were given a colour. The editor writes the colour on a span inside the link
 * (`<a href><span style="color: …">Book now</span></a>`), so the words take it but the link
 * itself keeps the Brand's link colour, and with it the underline, which a mail app draws in the
 * link's own colour: white words on a green line. Where every word of a link has the same
 * colour, the link is given it too.
 */
import { Parser } from "htmlparser2";

/**
 * Whether Liquid may write part of a link's opening tag itself (an attribute, its style), so a
 * style can't safely be added to it. Liquid inside another attribute's quoted value, such as a
 * detail in its address (`href="{{ unsubscribeUrl }}"`), leaves the tag's shape alone.
 */
export function liquidShapesTag(tag: string): boolean {
  const values = /\s([\w:-]+)\s*=\s*(["'])[\s\S]*?\2/g;
  const shape = tag.replaceAll(values, (whole, name: string) =>
    name.toLowerCase() === "style" ? whole : ` ${name}=""`,
  );
  return /\{[{%]/.test(shape);
}

/** The colour an inline style sets, as written. */
function colourOf(style: string | undefined): string | undefined {
  return /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style ?? "")?.[1]?.trim();
}

/**
 * `html` (a Slot's value, Liquid and all) with each link whose words all have one colour, given
 * by the tags inside it, taking that colour itself. A link with a colour of its own, with words
 * of several colours or of none, or whose tag Liquid writes part of (`liquidShapesTag`), stays
 * as written.
 */
export function colouredLinks(html: string): string {
  const edits: { start: number; end: number; colour: string }[] = [];
  let link:
    { start: number; end: number; own: boolean; colours: Set<string | undefined> } | undefined;
  /** The colour each tag open inside the link gives its words: its own, or the one around it. */
  const inside: (string | undefined)[] = [];
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === "a") {
        link = {
          start: parser.startIndex,
          end: parser.endIndex + 1,
          own: colourOf(attributes.style) !== undefined,
          colours: new Set(),
        };
        inside.length = 0;
      } else if (link) inside.push(colourOf(attributes.style) ?? inside.at(-1));
    },
    ontext(text) {
      if (link && text.trim() !== "") link.colours.add(inside.at(-1));
    },
    onclosetag(name) {
      if (name !== "a") {
        if (link) inside.pop();
        return;
      }
      const [colour] = link ? [...link.colours] : [];
      if (link && !link.own && link.colours.size === 1 && colour !== undefined) {
        edits.push({ start: link.start, end: link.end, colour });
      }
      link = undefined;
    },
  });
  parser.end(html);

  let out = "";
  let at = 0;
  for (const { start, end, colour } of edits) {
    out += html.slice(at, start) + withColour(html.slice(start, end), colour);
    at = end;
  }
  return out + html.slice(at);
}

/** A link's opening tag with `colour` first in its style; as it is when Liquid writes part of it. */
function withColour(tag: string, colour: string): string {
  // A colour is a few plain characters: anything else isn't written into a tag.
  if (liquidShapesTag(tag) || !/^[#\w(),.%\s-]+$/.test(colour)) return tag;
  const styled = /\sstyle\s*=\s*(["'])/i.exec(tag);
  if (styled) {
    const from = styled.index + styled[0].length;
    return `${tag.slice(0, from)}color:${colour};${tag.slice(from)}`;
  }
  return `${tag.slice(0, -1)} style="color:${colour}">`;
}
