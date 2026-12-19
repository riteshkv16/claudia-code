/* Small line icons, drawn for this app. They inherit the text colour. */
const base = { viewBox: '0 0 16 16', 'aria-hidden': true };
const line = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' };

export const PlusIcon = () => (
  <svg {...base} width="16" height="16"><path d="M8 3.2v9.6M3.2 8h9.6" {...line} strokeWidth="1.4" /></svg>
);
export const FolderIcon = () => (
  <svg {...base} width="15" height="15">
    <path d="M2 4.6c0-.6.5-1.1 1.1-1.1h2.7l1.4 1.5h5.7c.6 0 1.1.5 1.1 1.1v5.3c0 .6-.5 1.1-1.1 1.1H3.1c-.6 0-1.1-.5-1.1-1.1z" {...line} strokeWidth="1.3" />
  </svg>
);
export const SidebarIcon = () => (
  <svg {...base} width="16" height="16">
    <rect x="2" y="3" width="12" height="10" rx="2" {...line} strokeWidth="1.3" /><path d="M6 3.4v9.2" {...line} strokeWidth="1.3" />
  </svg>
);
export const PaneIcon = () => (
  <svg {...base} width="16" height="16">
    <rect x="2" y="3" width="12" height="10" rx="2" {...line} strokeWidth="1.3" /><path d="M10 3.4v9.2" {...line} strokeWidth="1.3" />
  </svg>
);
export const SendIcon = () => (
  <svg {...base} width="16" height="16"><path d="M8 13V3.6M3.6 7.6 8 3.2l4.4 4.4" {...line} strokeWidth="1.9" /></svg>
);
export const StopIcon = () => (
  <svg {...base} width="14" height="14"><rect x="3.5" y="3.5" width="9" height="9" rx="1.8" fill="currentColor" /></svg>
);
