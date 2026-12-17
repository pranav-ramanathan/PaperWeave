import { TEMPLATES, type listProjects } from '@paperweave/server';
import { AppBar } from '../../components/app-bar';
import { KitProvider } from '../../components/kit';
import { OpenRouterResult } from '../../components/openrouter-result';
import { ThemeSwitch } from '../../components/theme-switch';
import { OverlayRoot } from '../../components/ui/overlay-root';
import SignOut from '../SignOut';
import PapersClient from './PapersClient';

export default function NextPapers(props: {
  email: string;
  projects: Awaited<ReturnType<typeof listProjects>>;
  said: { error?: string; imported?: string; left?: string; deleted?: string };
}) {
  const { email, projects, said } = props;
  const templates = TEMPLATES.map(({ id, name, about }) => ({ id, name, about }));

  return (
    // `page` keeps the "Problem: " that functional.css puts before an alert.
    <main data-ui="next" className="page">
      <KitProvider>
        <OverlayRoot>
          <div className="desk">
            <AppBar home={null} className="desk-bar">
              <span className="text-muted-foreground [overflow-wrap:anywhere]">{email}</span>
              <a href="/account">Account</a>
              <SignOut variant="ghost" />
              <ThemeSwitch />
            </AppBar>
            <OpenRouterResult />
            <PapersClient
              email={email}
              initialProjects={projects}
              templates={templates}
              said={said}
            />
          </div>
        </OverlayRoot>
      </KitProvider>
    </main>
  );
}
