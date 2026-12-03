import { useEffect, useRef } from 'react';
import DOMPurify from 'dompurify';
import { t } from './i18n.mjs';

const previewHtml = {
  ALLOWED_TAGS: [
    'a', 'b', 'blockquote', 'br', 'caption', 'center', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt',
    'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'kbd', 'li',
    'ol', 'p', 'pre', 's', 'samp', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td',
    'tfoot', 'th', 'thead', 'tr', 'ul',
  ],
  ALLOWED_ATTR: ['align', 'alt', 'colspan', 'height', 'open', 'rowspan', 'src', 'start', 'title', 'width'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  RETURN_DOM_FRAGMENT: true,
};

function projectImagePath(documentPath, source) {
  const imagePath = source.split(/[?#]/, 1)[0];
  if (!imagePath || /^[\\/]/.test(imagePath)) return null;
  const segments = documentPath.split('/').slice(0, -1);
  try {
    for (const raw of imagePath.split('/')) {
      const segment = decodeURIComponent(raw);
      if (!segment || segment === '.') continue;
      if (/[/\\:\x00-\x1f\x7f]/u.test(segment)) return null;
      if (segment === '..') {
        if (!segments.length) return null;
        segments.pop();
      } else {
        segments.push(segment);
      }
    }
    return segments.join('/') || null;
  } catch {
    return null;
  }
}

export default function MarkdownPreview({ text, path, projectId, previewImage, renderMarkdown }) {
  const content = useRef(null);
  useEffect(() => {
    const objectUrls = [];
    let active = true;

    async function loadProjectImage(image, imagePath) {
      try {
        const { bytes, mime } = await previewImage({ projectId, path: imagePath });
        if (!active) return;
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        objectUrls.push(url);
        image.src = url;
      } catch {
        // Leave the alt text visible if an image is missing or cannot be read.
      }
    }

    async function render() {
      const html = await renderMarkdown(text);
      if (!active) return;
      const fragment = DOMPurify.sanitize(html, previewHtml);
      for (const image of fragment.querySelectorAll('img')) {
        const source = image.getAttribute('src')?.trim();
        image.removeAttribute('src');
        if (!source) continue;
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        const remote = URL.parse(source);
        if (remote?.protocol === 'https:' && !remote.username && !remote.password) {
          image.src = remote.href;
        } else {
          const imagePath = projectImagePath(path, source);
          if (imagePath && previewImage) void loadProjectImage(image, imagePath);
        }
      }
      content.current.replaceChildren(fragment);
    }
    void render().catch(() => {
      if (active) content.current.textContent = t('无法预览 Markdown。');
    });
    return () => {
      active = false;
      objectUrls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [text, path, projectId, previewImage, renderMarkdown]);

  return <article className="files-markdown-preview" ref={content} />;
}
