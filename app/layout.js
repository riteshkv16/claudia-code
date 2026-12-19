import './globals.css';

/* No title here on purpose: ClaudiaApp keeps the tab title in step with the open session. */
export const metadata = {
  description: 'A coding agent workspace that runs on any model you choose.',
};

/* Sets the first tab title and applies the saved colour mode before the first paint, so a dark page never flashes light. */
const themeBoot = `document.title='Claudia Code';try{var s=JSON.parse(localStorage.getItem('rkv.state.v1')||'{}'),t=s.settings&&s.settings.theme;if(t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.dataset.theme='dark'}catch(e){}`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
        {children}
      </body>
    </html>
  );
}
