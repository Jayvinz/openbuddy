import { useRef, useState, type ComponentPropsWithoutRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy } from 'lucide-react';

function PreBlock({ children }: ComponentPropsWithoutRef<'pre'>) {
  const preRef = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const text = preRef.current?.querySelector('code')?.innerText ?? preRef.current?.innerText ?? '';
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard may be blocked outside secure contexts */
    }
  };

  return (
    <div className="code-block">
      <button type="button" className="code-copy" onClick={copy} aria-label="复制代码" title="复制代码">
        {copied ? <Check size={13} /> : <Copy size={13} />}
        <span>{copied ? '已复制' : '复制'}</span>
      </button>
      <pre ref={preRef}>{children}</pre>
    </div>
  );
}

export function Markdown({
  children,
  className = '',
  resolveImage,
}: {
  children: string;
  className?: string;
  /** Optional hook for rewriting relative image sources (used by the project file preview). */
  resolveImage?: (src: string) => string;
}) {
  return (
    <div className={`markdown-body ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
        components={{
          pre: PreBlock,
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
          ...(resolveImage
            ? {
                img: ({ node: _node, src, alt, ...props }) => (
                  <img
                    {...props}
                    src={src ? resolveImage(String(src)) : undefined}
                    alt={alt || ''}
                    loading="lazy"
                  />
                ),
              }
            : {}),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
