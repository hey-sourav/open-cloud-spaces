import { XMLParser, type X2jOptions } from "fast-xml-parser";
import { SyntaxValidator } from "fast-xml-validator";
import { EntityDecoder } from "@nodable/entities";
import { asJsonObject, toJsonValue } from "./json.parser.js";
import type { JsonData } from "../types/json.types.js";
import {
  MAX_RESPONSE_BYTES as MAX_BYTES,
  MAX_RESPONSE_DEPTH as MAX_DEPTH,
  MAX_RESPONSE_NODES as MAX_NODES,
} from "../constants/limits.constants.js";
const xmlOptions: X2jOptions = {
  ignoreAttributes: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  // Attributes called "response" must remain strings.
  isArray: (name, _path, _leaf, attribute) =>
    !attribute && /^(?:[^:]+:)?(?:response|propstat)$/.test(name),
};

/** Check XML depth before invoking recursive parsers, respecting comments/CDATA. */
function inspectXml(text: string): boolean {
  const stack: { child: boolean; text: boolean; preserveSpace: boolean }[] = [];
  let nodes = 0;
  let mixed = false;
  let index = 0;
  function markText(value: string) {
    const node = stack[stack.length - 1];
    if (node && value.length && (value.trim() || node.preserveSpace))
      node.text = true;
  }
  while (index < text.length) {
    const start = text.indexOf("<", index);
    if (start < 0) break;
    markText(text.slice(index, start));
    if (
      text.startsWith("<!--", start) ||
      text.startsWith("<![CDATA[", start) ||
      text.startsWith("<?", start)
    ) {
      const cdata = text.startsWith("<![CDATA[", start);
      const marker = cdata
        ? "]]>"
        : text.startsWith("<!--", start)
          ? "-->"
          : "?>";
      const end = text.indexOf(
        marker,
        start + (cdata ? 9 : marker === "-->" ? 4 : 2),
      );
      if (end < 0)
        throw new Error(
          "Unterminated XML comment, CDATA or processing instruction.",
        );
      if (cdata) markText(text.slice(start + 9, end));
      index = end + marker.length;
      continue;
    }
    if (/^<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text.slice(start, start + 16))) {
      throw new Error(
        "XML declarations containing DTDs or entities are not supported.",
      );
    }
    let end = start + 1;
    let quote = "";
    for (; end < text.length; end++) {
      const char = text.charAt(end);
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "'") quote = char;
      else if (char === ">") break;
    }
    if (end === text.length) throw new Error("Unterminated XML tag.");
    const token = text.slice(start, end + 1);
    if (token.startsWith("</")) {
      const node = stack.pop();
      if (node?.child && node.text) mixed = true;
    } else if (!token.startsWith("<!")) {
      if (++nodes > MAX_NODES || stack.length + 1 > MAX_DEPTH)
        throw new Error("XML structure exceeds conversion limits.");
      const parent = stack.at(-1);
      if (parent) parent.child = true;
      let space: string | undefined;
      for (const attribute of token.matchAll(
        /([^\s=<>/]+)\s*=\s*("([^"]*)"|'([^']*)')/g,
      )) {
        if (attribute[1] === "xml:space") space = attribute[3] ?? attribute[4];
      }
      const preserveSpace =
        space === "preserve" ||
        (space === undefined &&
          (stack[stack.length - 1]?.preserveSpace ?? false));
      if (!/\/\s*>$/.test(token))
        stack.push({ child: false, text: false, preserveSpace });
    }
    index = end + 1;
  }
  return mixed;
}

export function parseXml(text: string): JsonData {
  const mixed = inspectXml(text);
  SyntaxValidator.validate(text, {
    multipleRoots: false,
    invalidCharSequence: { comment: true, tagValue: true, attrLt: true },
  });
  const entityDecoder = new EntityDecoder({
    numericAllowed: true,
    ncr: { nullNCR: "throw" },
    onInputEntity: () => "throw",
    onExternalEntity: () => "throw",
    limit: {
      maxTotalExpansions: MAX_NODES,
      maxExpandedLength: MAX_BYTES,
      applyLimitsTo: "all",
    },
  });
  const parsed: unknown = new XMLParser({
    ...xmlOptions,
    entityDecoder,
    preserveOrder: mixed,
  }).parse(text);
  return mixed
    ? { xml: toJsonValue(parsed) }
    : asJsonObject(toJsonValue(parsed));
}
