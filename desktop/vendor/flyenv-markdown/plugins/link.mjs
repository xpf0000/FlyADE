import { isExternal, treatAsHtml } from '../shared.mjs';
const indexRE = /(^|.*\/)index.md(#?.*)$/i;
export const linkPlugin = (md, externalAttrs, base)=>{
    md.renderer.rules.link_open = (tokens, idx, options, env, self)=>{
        const token = tokens[idx];
        const hrefIndex = token.attrIndex('href');
        const targetIndex = token.attrIndex('target');
        const downloadIndex = token.attrIndex('download');
        if (hrefIndex >= 0 && targetIndex < 0 && downloadIndex < 0) {
            const hrefAttr = token.attrs[hrefIndex];
            const url = hrefAttr[1];
            if (isExternal(url)) {
                Object.entries(externalAttrs).forEach(([key, val])=>{
                    token.attrSet(key, val);
                });
                hrefAttr[1] = url;
            } else {
                const { pathname, protocol } = new URL(url, 'http://a.com');
                if (!url.startsWith('#') && protocol.startsWith('http') && treatAsHtml(pathname)) {
                    normalizeHref(hrefAttr);
                } else if (url.startsWith('#')) {
                    hrefAttr[1] = decodeURI(hrefAttr[1]);
                }
                if (hrefAttr[1].startsWith('/')) {
                    hrefAttr[1] = `${base}${hrefAttr[1]}`.replace(/\/+/g, '/');
                }
            }
        }
        return self.renderToken(tokens, idx, options);
    };
    function normalizeHref(hrefAttr) {
        let url = hrefAttr[1];
        const indexMatch = url.match(indexRE);
        if (indexMatch) {
            const [, path, hash] = indexMatch;
            url = path + hash;
        } else {
            const cleanUrl = url.replace(/[?#].*$/, '');
            const parsed = new URL(url, 'http://a.com');
            url = cleanUrl + parsed.search + parsed.hash;
        }
        if (!url.startsWith('/') && !url.startsWith('./')) {
            url = './' + url;
        }
        hrefAttr[1] = decodeURI(url);
    }
};
