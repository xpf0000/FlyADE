import { useMemo, useState } from 'react';
import { ChevronRight, Folder, GitBranch } from 'lucide-react';
import { t } from './i18n.mjs';

const sources = [
  { prefix: 'refs/heads/', label: '本地分支' },
  { prefix: 'refs/remotes/', label: '远程分支' },
];

function branchNodes(branches, prefix) {
  const roots = new Map();
  for (const ref of branches) {
    if (!ref.startsWith(prefix)) continue;
    const folders = ref.slice(prefix.length).split('/');
    const name = folders.pop();
    let nodes = roots;
    let path = prefix;
    for (const folder of folders) {
      path += `${folder}/`;
      if (!nodes.has(folder)) nodes.set(folder, { name: folder, path, children: new Map() });
      nodes = nodes.get(folder).children;
    }
    nodes.set(name, { name, ref });
  }
  return roots;
}

function BranchChoice({ name, refName, selected, select }) {
  return <label className="branch-tree-row branch-choice" title={refName.replace(/^refs\/(heads|remotes)\//, '') || name}>
    <input type="radio" name="worktreeBaseRef" value={refName} checked={selected === refName} onChange={() => select(refName)} />
    <span className="truncate">{name}</span>
  </label>;
}

function BranchNodes({ nodes, currentRef, selected, select }) {
  return Array.from(nodes.values(), node => node.children
    ? <details key={node.path} open={currentRef?.startsWith(node.path)}>
      <summary className="branch-tree-row"><ChevronRight size={13} className="branch-chevron" /><Folder size={14} /><span className="truncate">{node.name}</span></summary>
      <div className="branch-tree-children"><BranchNodes nodes={node.children} currentRef={currentRef} selected={selected} select={select} /></div>
    </details>
    : <BranchChoice key={node.ref} name={node.name} refName={node.ref} selected={selected} select={select} />);
}

export default function WorktreeBranchPicker({ branches, currentRef }) {
  const [selected, select] = useState(currentRef ?? '');
  const groups = useMemo(() => sources.map(source => ({ ...source, nodes: branchNodes(branches, source.prefix) })), [branches]);
  const source = sources.find(({ prefix }) => selected.startsWith(prefix));
  const selectedName = source ? selected.slice(source.prefix.length) : t('当前提交（HEAD）');
  return <fieldset className="branch-picker">
    <legend>{t('基准分支')}</legend>
    <div className="branch-picker-selection" title={selectedName}>
      <GitBranch size={14} /><span className="truncate">{selectedName}</span>
      {source && <small>{t(source.label)}</small>}
    </div>
    <div className="branch-tree">
      {!currentRef && <BranchChoice name={t('当前提交（HEAD）')} refName="" selected={selected} select={select} />}
      {groups.map(({ prefix, label, nodes }) => <details key={prefix} open={prefix === sources[0].prefix}>
        <summary className="branch-tree-row branch-tree-source"><ChevronRight size={13} className="branch-chevron" /><span>{t(label)}</span></summary>
        <div className="branch-tree-children">
          {nodes.size ? <BranchNodes nodes={nodes} currentRef={currentRef} selected={selected} select={select} />
            : <p className="branch-tree-empty">{t('没有分支')}</p>}
        </div>
      </details>)}
    </div>
  </fieldset>;
}
