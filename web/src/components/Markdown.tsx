import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

type MdNode = { type: string; value?: string; children?: MdNode[] };

/** Raw HTML in the markdown becomes literal text, so `<b>` reads as `<b>`. */
function remarkHtmlAsText() {
  const walk = (node: MdNode) => {
    if (node.type === "html") node.type = "text";
    node.children?.forEach(walk);
  };
  return walk;
}

/**
 * Links open in a new tab without a referrer. A link whose URL the default
 * transform dropped (javascript:, data: ...) is plain text.
 */
const components: Components = {
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  // img-src is 'self' and agent output is untrusted: show what the image was, not the image.
  img: ({ alt, src }) => (
    <span className="img-ref">{`[image: ${alt || "no description"}${typeof src === "string" && src ? ` ${src}` : ""}]`}</span>
  ),
};

/**
 * Markdown as React elements (ADR 0042): GitHub-flavoured, raw HTML not
 * rendered (it shows as text), the tree sanitised.
 */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkHtmlAsText]}
        rehypePlugins={[rehypeSanitize]}
        skipHtml={false}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
