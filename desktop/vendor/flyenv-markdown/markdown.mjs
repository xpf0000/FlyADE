import { frontmatterPlugin } from '@mdit-vue/plugin-frontmatter';
import { headersPlugin } from '@mdit-vue/plugin-headers';
import { sfcPlugin } from '@mdit-vue/plugin-sfc';
import { titlePlugin } from '@mdit-vue/plugin-title';
import { tocPlugin } from '@mdit-vue/plugin-toc';
import { slugify } from '@mdit-vue/shared';
import { MarkdownItAsync } from 'markdown-it-async';
import anchorPlugin from 'markdown-it-anchor';
import attrsPlugin from 'markdown-it-attrs';
import { full as emojiPlugin } from 'markdown-it-emoji';
import { containerPlugin } from './plugins/containers.mjs';
import { gitHubAlertsPlugin } from './plugins/githubAlerts.mjs';
import { highlight as createHighlighter } from './plugins/highlight.mjs';
import { highlightLinePlugin } from './plugins/highlightLines.mjs';
import { imagePlugin } from './plugins/image.mjs';
import { lineNumberPlugin } from './plugins/lineNumbers.mjs';
import { linkPlugin } from './plugins/link.mjs';
import { preWrapperPlugin } from './plugins/preWrapper.mjs';
import { restoreEntities } from './plugins/restoreEntities.mjs';
let md;
let _disposeHighlighter;
export function disposeMdItInstance() {
    if (md) {
        md = undefined;
        _disposeHighlighter?.();
    }
}
export async function createMarkdownRenderer() {
    if (md) return md;
    const theme = {
        light: 'github-light',
        dark: 'github-dark'
    };
    const codeCopyButtonTitle = 'Copy Code';
    const hasSingleTheme = typeof theme === 'string' || 'name' in theme;
    const [highlight, dispose] = await createHighlighter(theme, {}, console);
    _disposeHighlighter = dispose;
    md = new MarkdownItAsync({
        html: true,
        linkify: true,
        highlight,
        xhtmlOut: true
    });
    md.linkify.set({
        fuzzyLink: false
    });
    md.use(restoreEntities);
    md.use(highlightLinePlugin).use(preWrapperPlugin, {
        codeCopyButtonTitle,
        hasSingleTheme
    }).use(containerPlugin, {
        hasSingleTheme
    }).use(imagePlugin).use(linkPlugin, {
        target: '_blank',
        rel: 'noreferrer'
    }, '/').use(lineNumberPlugin, false);
    md.renderer.rules.table_open = function() {
        return '<table tabindex="0">\n';
    };
    md.use(gitHubAlertsPlugin);
    md.use(attrsPlugin, undefined);
    md.use(emojiPlugin, {});
    md.use(anchorPlugin, {
        slugify,
        getTokensText: (tokens)=>{
            return tokens.filter((t)=>![
                    'html_inline',
                    'emoji'
                ].includes(t.type)).map((t)=>t.content).join('');
        },
        permalink: anchorPlugin.permalink.linkInsideHeader({
            symbol: '&ZeroWidthSpace;',
            renderAttrs: (slug, state)=>{
                const idx = state.tokens.findIndex((token)=>{
                    const attrs = token.attrs;
                    const id = attrs?.find((attr)=>attr[0] === 'id');
                    return id && slug === id[1];
                });
                const title = state.tokens[idx + 1].content;
                return {
                    'aria-label': `Permalink to "${title}"`
                };
            }
        })
    }).use(frontmatterPlugin, {});
    md.use(headersPlugin, {
        level: [
            2,
            3,
            4,
            5,
            6
        ],
        slugify
    });
    md.use(sfcPlugin, {}).use(titlePlugin).use(tocPlugin, {});
    try {
        const mathPlugin = await import('markdown-it-mathjax3');
        md.use(mathPlugin.default ?? mathPlugin, {});
        const orig = md.renderer.rules.math_block;
        md.renderer.rules.math_block = (tokens, idx, options, env, self)=>{
            return orig(tokens, idx, options, env, self).replace(/^<mjx-container /, '<mjx-container tabindex="0" ');
        };
    } catch (error) {
        throw new Error('You need to install `markdown-it-mathjax3` to use math support.');
    }
    return md;
}
