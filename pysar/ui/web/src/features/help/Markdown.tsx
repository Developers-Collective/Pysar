// A doc's parsed blocks as React elements. Links to other docs open them in
// the help window, web links open in the browser and #anchors scroll.

import type { CSSProperties, MouseEvent, ReactElement, ReactNode } from "react";
import { type LinkTarget, linkTarget, resolvePath } from "./helpModel";
import styles from "./Markdown.module.css";
import type { Inline } from "./markdownInlineModel";
import type { Align, Block } from "./markdownModel";

/** A link target that opens something: a page, an anchor or a web address. */
type OpenTarget = Exclude<LinkTarget, { kind: "none" }>;

/**
 * What Markdown needs to resolve a doc's links and images, and to open a
 * link the user clicks.
 */
export interface DocLinks {
  /** The doc's path in docs/ for resolving relative links. */
  path: string;

  /** IDs of pages available in the help window. */
  shown: ReadonlySet<string>;

  /** Image URLs keyed by their paths relative to docs/. */
  images: Readonly<Record<string, string>>;
  follow(target: OpenTarget): void;
}

/**
 * Render a doc's blocks as React elements. A click on a link goes to
 * links.follow instead of the browser's own navigation.
 */
export function Markdown({ blocks, links }: { blocks: readonly Block[]; links: DocLinks }): ReactElement {
  return (
    <div className={styles.doc}>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} links={links} />
      ))}
    </div>
  );
}

interface BlockViewProps {
  block: Block;
  links: DocLinks;

  /** Show a paragraph without its <p>, as the items of a tight list do. */
  tight?: boolean;
}

function BlockView({ block, links, tight = false }: BlockViewProps): ReactNode {
  switch (block.type) {
    case "heading": {
      // The article's h1 is the page's title, so its sections start at h2.
      const Tag = `h${Math.min(6, Math.max(2, block.level))}` as "h2";
      return (
        <Tag id={block.id}>
          <Inlines nodes={block.children} links={links} />
        </Tag>
      );
    }
    case "paragraph": {
      const inlines = <Inlines nodes={block.children} links={links} />;
      return tight ? inlines : <p>{inlines}</p>;
    }
    case "list": {
      const items = block.items.map((item, index) => (
        <li key={index}>
          {item.map((child, at) => (
            <BlockView key={at} block={child} links={links} tight={block.tight} />
          ))}
        </li>
      ));

      if (!block.ordered) {
        return <ul>{items}</ul>;
      }

      const start = block.start === 1 ? undefined : block.start;
      return <ol start={start}>{items}</ol>;
    }
    case "code":
      return (
        <pre className={styles.codeBlock}>
          <code>{block.text}</code>
        </pre>
      );
    case "quote":
      return (
        <blockquote>
          {block.children.map((child, index) => (
            <BlockView key={index} block={child} links={links} />
          ))}
        </blockquote>
      );
    case "table":
      return (
        <div className={styles.tableScroll}>
          <table>
            <thead>
              <tr>
                {block.head.map((cell, index) => (
                  <th key={index} style={alignStyle(block.align[index])}>
                    <Inlines nodes={cell} links={links} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, at) => (
                <tr key={at}>
                  {row.map((cell, index) => (
                    <td key={index} style={alignStyle(block.align[index])}>
                      <Inlines nodes={cell} links={links} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "rule":
      return <hr />;
  }
}

const alignStyle = (align: Align | undefined): CSSProperties | undefined => (align ? { textAlign: align } : undefined);

function Inlines({ nodes, links }: { nodes: readonly Inline[]; links: DocLinks }): ReactElement {
  return (
    <>
      {nodes.map((node, index) => (
        <InlineView key={index} node={node} links={links} />
      ))}
    </>
  );
}

function InlineView({ node, links }: { node: Inline; links: DocLinks }): ReactNode {
  switch (node.type) {
    case "text":
      return node.text;
    case "code":
      return <code>{node.text}</code>;
    case "strong":
      return (
        <strong>
          <Inlines nodes={node.children} links={links} />
        </strong>
      );
    case "em":
      return (
        <em>
          <Inlines nodes={node.children} links={links} />
        </em>
      );
    case "break":
      return <br />;
    case "image": {
      const path = /^https?:/i.test(node.src) ? null : resolvePath(links.path, node.src);
      const src = path === null ? undefined : links.images[path];

      // Only the docs' own images show. Any other image shows its alt text.
      // The page's content security policy would block it anyway.
      return src ? (
        <img src={src} alt={node.alt} className={styles.image} />
      ) : (
        <span className={styles.missing}>{node.alt}</span>
      );
    }
    case "link": {
      const target = linkTarget(links.path, node.href, links.shown);
      const children = <Inlines nodes={node.children} links={links} />;
      if (target.kind === "none") {
        return children;
      }

      const onClick = (event: MouseEvent): void => {
        event.preventDefault();
        links.follow(target);
      };

      const external = target.kind === "web";
      const title = external ? target.url : undefined;
      return (
        <a href={hrefOf(target)} onClick={onClick} title={title}>
          {children}
          {external && (
            <span className={styles.external} aria-hidden="true">
              ↗
            </span>
          )}
        </a>
      );
    }
  }
}

/** Return the href of a link to target. A click never follows it. */
function hrefOf(target: OpenTarget): string {
  switch (target.kind) {
    case "web":
      return target.url;
    case "anchor":
      return `#${target.anchor}`;
    case "page":
      return `#${target.id}`;
  }
}
