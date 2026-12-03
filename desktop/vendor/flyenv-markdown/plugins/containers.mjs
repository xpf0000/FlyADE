import container from 'markdown-it-container';
import { extractTitle, getAdaptiveThemeMarker } from './preWrapper.mjs';
const containerCompat = container;
export const containerPlugin = (md, options, containerOptions)=>{
    md.use(...createContainer('tip', containerOptions?.tipLabel || 'TIP', md)).use(...createContainer('info', containerOptions?.infoLabel || 'INFO', md)).use(...createContainer('warning', containerOptions?.warningLabel || 'WARNING', md)).use(...createContainer('danger', containerOptions?.dangerLabel || 'DANGER', md)).use(...createContainer('details', containerOptions?.detailsLabel || 'Details', md)).use(containerCompat, 'v-pre', {
        render: (tokens, idx)=>tokens[idx].nesting === 1 ? `<div v-pre>\n` : `</div>\n`
    }).use(containerCompat, 'raw', {
        render: (tokens, idx)=>tokens[idx].nesting === 1 ? `<div class="vp-raw">\n` : `</div>\n`
    }).use(...createCodeGroup(options, md));
};
function createContainer(klass, defaultTitle, md) {
    return [
        containerCompat,
        klass,
        {
            render (tokens, idx) {
                const token = tokens[idx];
                const info = token.info.trim().slice(klass.length).trim();
                const attrs = md.renderer.renderAttrs(token);
                if (token.nesting === 1) {
                    const title = md.renderInline(info || defaultTitle);
                    if (klass === 'details') return `<details class="${klass} custom-block"${attrs}><summary>${title}</summary>\n`;
                    return `<div class="${klass} custom-block"${attrs}><p class="custom-block-title">${title}</p>\n`;
                } else return klass === 'details' ? `</details>\n` : `</div>\n`;
            }
        }
    ];
}
function createCodeGroup(options, md) {
    return [
        containerCompat,
        'code-group',
        {
            render (tokens, idx) {
                if (tokens[idx].nesting === 1) {
                    let tabs = '';
                    let checked = 'checked';
                    for(let i = idx + 1; !(tokens[i].nesting === -1 && tokens[i].type === 'container_code-group_close'); ++i){
                        const isHtml = tokens[i].type === 'html_block';
                        if (tokens[i].type === 'fence' && tokens[i].tag === 'code' || isHtml) {
                            const title = extractTitle(isHtml ? tokens[i].content : tokens[i].info, isHtml);
                            if (title) {
                                tabs += `<input type="radio" name="group-${idx}" id="tab-${i}" ${checked}><label data-title="${md.utils.escapeHtml(title)}" for="tab-${i}">${title}</label>`;
                                if (checked && !isHtml) tokens[i].info += ' active';
                                checked = '';
                            }
                        }
                    }
                    return `<div class="vp-code-group${getAdaptiveThemeMarker(options)}"><div class="tabs">${tabs}</div><div class="blocks">\n`;
                }
                return `</div></div>\n`;
            }
        }
    ];
}
