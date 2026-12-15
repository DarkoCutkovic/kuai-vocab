import { Fragment } from "react";

interface FormattedTextProps {
  text: string;
  className?: string;
}

/**
 * Renders inline **bold** and `formula/code` spans cleanly without raw markdown characters.
 */
function renderInline(line: string) {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    const boldMatch = part.match(/^\*\*(.+)\*\*$/);
    if (boldMatch) {
      return <strong key={i}>{boldMatch[1]}</strong>;
    }
    const codeMatch = part.match(/^`(.+)`$/);
    if (codeMatch) {
      return (
        <code key={i} className="fmt-code">
          {codeMatch[1]}
        </code>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/**
 * Lightweight, scannable formatter for AI grammar explanations, rules, and tutor replies.
 * Supports paragraphs, bullet lists (- / • / *), numbered points (1. 2.),
 * formula/tip callout prefixes, **bold**, and `code` chips.
 */
export function FormattedText({ text, className = "" }: FormattedTextProps) {
  const raw = (text || "").replace(/\r\n/g, "\n").trim();
  if (!raw) return null;

  const lines = raw.split("\n");
  const blocks: Array<
    | { type: "p"; lines: string[] }
    | { type: "ul"; items: string[] }
    | { type: "ol"; items: Array<{ num: string; text: string }> }
    | { type: "callout"; label: string; body: string }
  > = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      // Blank line forces a new paragraph block
      const last = blocks[blocks.length - 1];
      if (last && last.type === "p") {
        blocks.push({ type: "p", lines: [] });
      }
      continue;
    }

    const ulMatch = line.match(/^[-•*]\s+(.+)$/);
    if (ulMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.type === "ul") {
        last.items.push(ulMatch[1]);
      } else {
        blocks.push({ type: "ul", items: [ulMatch[1]] });
      }
      continue;
    }

    const olMatch = line.match(/^(\d+)[.)]\s+(.+)$/);
    if (olMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.type === "ol") {
        last.items.push({ num: olMatch[1], text: olMatch[2] });
      } else {
        blocks.push({
          type: "ol",
          items: [{ num: olMatch[1], text: olMatch[2] }],
        });
      }
      continue;
    }

    const calloutMatch = line.match(
      /^(Formula|Pattern|Structure|Rule|Tip|Note|Watch out|Common mistake):\s*(.+)$/i
    );
    if (calloutMatch) {
      blocks.push({
        type: "callout",
        label: calloutMatch[1],
        body: calloutMatch[2],
      });
      continue;
    }

    const last = blocks[blocks.length - 1];
    if (last && last.type === "p") {
      last.lines.push(line);
    } else {
      blocks.push({ type: "p", lines: [line] });
    }
  }

  const nonEmptyBlocks = blocks.filter(
    (b) => b.type !== "p" || b.lines.length > 0
  );

  return (
    <div className={`fmt-root ${className}`.trim()}>
      {nonEmptyBlocks.map((block, idx) => {
        if (block.type === "ul") {
          return (
            <ul key={idx} className="fmt-ul">
              {block.items.map((item, j) => (
                <li key={j}>{renderInline(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={idx} className="fmt-ol">
              {block.items.map((item, j) => (
                <li key={j}>
                  <span className="fmt-ol-num">{item.num}</span>
                  <span>{renderInline(item.text)}</span>
                </li>
              ))}
            </ol>
          );
        }
        if (block.type === "callout") {
          return (
            <div key={idx} className="fmt-callout">
              <span className="fmt-callout-label">{block.label}</span>
              <span className="fmt-callout-body">{renderInline(block.body)}</span>
            </div>
          );
        }
        return (
          <p key={idx} className="fmt-p">
            {block.lines.map((ln, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {renderInline(ln)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
