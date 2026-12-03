const RE = /{([\d,-]+)}/;
export const highlightLinePlugin = (md)=>{
    const fence = md.renderer.rules.fence;
    md.renderer.rules.fence = (...args)=>{
        const [tokens, idx] = args;
        const token = tokens[idx];
        const attr = token.attrs && token.attrs[0];
        let lines = null;
        if (!attr) {
            const rawInfo = token.info;
            if (!rawInfo || !RE.test(rawInfo)) {
                return fence(...args);
            }
            const langName = rawInfo.replace(RE, '').trim();
            token.info = langName;
            lines = RE.exec(rawInfo)[1];
        }
        if (!lines) {
            lines = attr[0];
            if (!lines || !/[\d,-]+/.test(lines)) {
                return fence(...args);
            }
        }
        token.info += ' ' + lines;
        return fence(...args);
    };
};
