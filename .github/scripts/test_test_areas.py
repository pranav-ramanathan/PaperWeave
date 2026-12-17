"""The selector (test-areas.py): what a change runs, and that it runs everything when unsure.

    python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""
import importlib.util
import os
import re
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
spec = importlib.util.spec_from_file_location('areas', os.path.join(HERE, 'test-areas.py'))
areas = importlib.util.module_from_spec(spec)
spec.loader.exec_module(areas)
MAP = os.path.join(ROOT, '.github', 'test-areas.yml')


def picks(*files):
    old = os.getcwd()
    os.chdir(ROOT)
    try:
        return areas.decide(areas.yaml.safe_load(open(MAP)), list(files))
    finally:
        os.chdir(old)


class Decide(unittest.TestCase):
    def test_docs_only_runs_no_browser_or_sandbox_tests(self):
        self.assertEqual(picks('docs/status.md', 'README.md')[:2], ('none', 'none'))

    def test_a_change_to_the_ci_runs_everything(self):
        for f in ('.github/workflows/ci.yml', '.github/actions/changes/action.yml',
                  '.github/test-areas.yml', '.github/scripts/test-areas.py'):
            self.assertEqual(picks(f)[:2], ('all', 'all'), f)

    def test_pages_only_runs_the_pages_specs(self):
        e2e, sandbox = picks('apps/web/lib/pages/far.ts', 'apps/web/app/next/pages.css')[:2]
        self.assertEqual(sandbox, 'none')
        specs = e2e.split()
        self.assertIn('tests/e2e/pages.perf.spec.ts', specs)
        self.assertTrue(all(os.path.basename(s).startswith('pages') for s in specs))

    def test_pages_modules_the_editor_loads_are_shared(self):
        self.assertEqual(picks('apps/web/lib/pages/settle.ts')[0], 'all')

    def test_gitsync_runs_its_browser_spec_and_its_sandbox_tests(self):
        e2e, sandbox = picks('apps/gitsync/src/handlers.ts')[:2]
        self.assertEqual(e2e, 'tests/e2e/github.spec.ts')
        self.assertIn('apps/gitsync/src/jobs.sandbox.test.ts', sandbox.split())
        self.assertTrue(all(s.startswith('apps/gitsync/') for s in sandbox.split()))
        # What the browser tests start it with, and the fake GitHub's script: everything.
        for f in ('playwright.config.ts', 'scripts/fake-github.ts', 'tests/e2e/github.ts'):
            self.assertEqual(picks(f)[:2], ('all', 'all'), f)

    def test_a_shared_package_runs_everything(self):
        self.assertEqual(picks('packages/layout/src/breaker.ts')[:2], ('all', 'all'))

    def test_the_core_runs_everything(self):
        # What every editing session runs through: a change there has broken specs far from the
        # files it touched, so it runs every browser spec and every sandbox test.
        for f in (
            'apps/web/app/projects/[id]/files/[fileId]/FileEditor.tsx',
            'apps/web/app/projects/[id]/files/[fileId]/BuildPane.tsx',
            'apps/web/app/projects/[id]/files/[fileId]/PdfView.tsx',
            'apps/web/app/projects/[id]/files/[fileId]/Panes.tsx',
            'apps/web/lib/pages/PagesView.ts',
            'apps/web/lib/pages/view.ts',
            'apps/web/lib/visual.ts',
            'apps/web/components/workspace-shell.tsx',
            'packages/bridge/src/project.ts',
            'packages/latex/src/prelude.ts',
            'packages/server/src/sync.ts',
            'apps/sync/src/server.ts',
            'apps/workers/src/compile.ts',
        ):
            self.assertEqual(picks(f)[:2], ('all', 'all'), f)

    def test_a_core_file_beside_pages_files_runs_everything(self):
        # #419: Pages files and the view FileEditor mounts.
        self.assertEqual(
            picks('apps/web/lib/pages/far.ts', 'apps/web/lib/pages/view.ts')[:2], ('all', 'all')
        )

    def test_a_file_no_rule_names_runs_everything(self):
        for f in ('playwright.config.ts', 'package.json', 'pnpm-lock.yaml', 'tests/e2e/helpers.ts',
                  'vitest.config.ts', 'infra/compose.yaml', '.prettierrc'):
            self.assertEqual(picks(f)[:2] + picks(f)[3:], ('all', 'all', 'all'), f)

    def test_words_only_need_prettier_on_themselves(self):
        # e2e, sandbox, check: nothing but the format of the changed files.
        for files in (
            ['docs/pages/handoff/FEEL-ROUND.md', 'docs/pages/handoff/TEST-LEDGER.md'],
            ['AGENTS.md', 'README.md', 'LICENSE'],
            ['.claude/skills/ponytail/SKILL.md', '.agents/skills/be-delusional/SKILL.md'],
            ['docs/pages/tasks/tasks-remaining.json', 'docs/pages/probe/shot.png'],
            [],
        ):
            e2e, sandbox, _, check = picks(*files)
            self.assertEqual((e2e, sandbox, check), ('none', 'none', 'format'), files)

    def test_words_beside_code_and_scripts_among_words_keep_lint_types_and_units(self):
        for f in (
            'apps/web/README.md',  # beside code
            'docs/pages/probe/run.mjs',  # eslint reads it
            '.claude/skills/ui-ux-pro-max/scripts/search.py',
            'docs/package.json',  # settings for the files beside it
            'docs/.prettierrc',
            'docs/settings.md',  # settings.test.ts reads it
            'docs/import-matrix.md',
        ):
            self.assertEqual(picks(f)[:2] + picks(f)[3:], ('none', 'none', 'all'), f)
        self.assertEqual(picks('docs/status.md', 'apps/web/lib/visual.test.ts')[3], 'all')

    def test_what_tests_read_from_disk_is_not_words(self):
        self.assertEqual(picks('fixtures/import/paper/README.md')[:2], ('all', 'all'))
        e2e, sandbox, _, check = picks('research/pdf-edit/corpus2/x/notes.md')
        self.assertEqual((e2e, sandbox, check), ('none', 'all', 'all'))

    def test_a_unit_test_runs_no_browser_or_sandbox_tests(self):
        for f in ('packages/layout/src/settled.test.ts', 'apps/web/lib/pages/erase.test.ts',
                  'apps/web/components/file-sidebar.test.ts', 'apps/sync/src/words.test.ts'):
            self.assertEqual(picks(f)[:2] + picks(f)[3:], ('none', 'none', 'all'), f)
        # With what it tests, what that needs.
        self.assertEqual(
            picks('packages/layout/src/settled.test.ts', 'packages/layout/src/settled.ts')[:2],
            ('all', 'all'),
        )

    def test_a_sandbox_test_runs_itself(self):
        f = 'apps/workers/src/compile.sandbox.test.ts'
        self.assertEqual(picks(f)[:2], ('none', f))
        self.assertEqual(picks(f, 'apps/workers/src/compile.ts')[:2], ('all', 'all'))
        # Beside an area's tests: both.
        both = picks('packages/server/src/files.sandbox.test.ts', 'apps/web/app/page.tsx')[1].split()
        self.assertIn('packages/server/src/files.sandbox.test.ts', both)
        self.assertIn('apps/web/app/fonts/tex/[hash]/csp.sandbox.test.ts', both)
        self.assertEqual(picks('apps/workers/src/gone.sandbox.test.ts')[:2], ('none', 'none'))

    def test_a_spec_runs_itself(self):
        f = 'tests/e2e/recover.spec.ts'
        self.assertEqual(picks(f, 'docs/pages/HANDOFF.md')[:2], (f, 'none'))
        self.assertEqual(picks(f, 'tests/e2e/helpers.ts')[:2], ('all', 'all'))
        both = picks(f, 'apps/web/lib/pages/far.ts')[0].split()
        self.assertIn(f, both)
        self.assertIn('tests/e2e/pages.spec.ts', both)

    def test_a_spec_with_a_run_of_its_own_runs_everything(self):
        # pdf-edit, mail-down and the VERSIONS=0 steps, and the dark job (@a11y), run only then.
        for f in ('tests/e2e/pdf-edit.spec.ts', 'tests/e2e/mail-down.spec.ts',
                  'tests/e2e/versions.spec.ts', 'tests/e2e/merge.spec.ts',
                  'tests/e2e/history-versions.spec.ts'):
            self.assertEqual(picks(f)[0], 'all', f)
        self.assertEqual(picks('tests/e2e/a11y.spec.ts')[0], 'all')

    def test_a_pages_spec_runs_the_pages_specs(self):
        specs = picks('tests/e2e/pages-crops.spec.ts')[0].split()
        self.assertGreater(len(specs), 10)
        self.assertIn('tests/e2e/pages.perf.spec.ts', specs)


class Sound(unittest.TestCase):
    """What the map takes for granted when it runs less (test-areas.yml, at the top), read from
    the repository: a change that makes one false fails here, in check-select."""

    CODE = ('.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs')
    # What the checks build and run. (scripts/ too: vitest runs its *.test.ts.)
    TOPS = ('apps/', 'packages/', 'scripts/', 'tests/')

    @classmethod
    def setUpClass(cls):
        tracked = subprocess.run(
            ['git', 'ls-files', '-z'], cwd=ROOT, check=True, capture_output=True, text=True
        ).stdout.split('\0')
        cls.tracked = {f for f in tracked if f}
        cls.code = {}
        for f in cls.tracked:
            if f.endswith(cls.CODE) and (f.startswith(cls.TOPS) or '/' not in f):
                try:
                    with open(os.path.join(ROOT, f), encoding='utf8') as fh:
                        lines = fh.read().splitlines()
                except FileNotFoundError:  # deleted in the work tree
                    continue
                # Not the lines that are only a comment.
                cls.code[f] = [l for l in lines if not l.lstrip().startswith(('//', '*', '/*'))]
        with open(MAP) as fh:
            cls.spec = areas.yaml.safe_load(fh)

    def test_it_reads_the_code(self):
        self.assertGreater(len(self.code), 300)

    def test_nothing_imports_a_test_file(self):
        # So a changed test or spec can change only what it does itself.
        imp = re.compile(r"""(?:from|import|require\()\s*\(?\s*['"][^'"]*\.(?:test|spec)(?:\.tsx?|\.js)?['"]""")
        hits = [f'{f}: {l.strip()}' for f, ls in self.code.items() for l in ls if imp.search(l)]
        self.assertEqual(hits, [])

    def test_code_reads_only_the_docs_the_map_names(self):
        named = next(r for r in self.spec['rules'] if 'docs/settings.md' in r['paths'])
        self.assertNotIn('check', named)
        read = [areas.glob_re(p) for p in named['paths']]
        path = re.compile(r'docs/[\w./@-]*[\w-]')
        folder = re.compile(r"""(?:join|resolve|readdir\w*|readFile\w*|glob\w*)\([^)]*['"]docs['"]""")
        hits = []
        for f, ls in self.code.items():
            if f == 'vitest.config.ts':  # forceRerunTriggers names the folder, and reads nothing
                continue
            for l in ls:
                hits += [f'{f}: {m}' for m in path.findall(l)
                         if m in self.tracked and not any(r.match(m) for r in read)]
                hits += [f'{f}: {l.strip()}' for _ in folder.findall(l)]
        self.assertEqual(hits, [])

    def test_code_reads_nothing_of_the_agents_folders_or_the_root_words(self):
        word = re.compile(r"""\.claude/|\.agents/|['"`/](?:AGENTS\.md|CLAUDE\.md|LICENSE)['"`]|['"`](?:\.\./)*README\.md['"`]""")
        hits = [f'{f}: {l.strip()}' for f, ls in self.code.items() for l in ls if word.search(l)]
        self.assertEqual(hits, [])

    def test_prettier_needs_nothing_but_itself(self):
        # check-lint runs the lockfile's prettier alone on a words-only pull request.
        with open(os.path.join(ROOT, '.prettierrc')) as fh:
            self.assertNotIn('plugins', fh.read())

    def test_words_are_no_kind_of_file_that_lint_or_types_read(self):
        self.assertFalse(areas.WORDS & {*self.CODE, '.css', '.yml', '.yaml'})


def plan(*files):
    return areas.repeat_plan(areas.yaml.safe_load(open(MAP)), list(files))


class Repeat(unittest.TestCase):
    """The repeat job: the specs a pull request adds or changes, each in the run it needs."""

    def test_no_spec_changed_runs_nothing(self):
        p = plan('apps/web/lib/visual.ts', 'tests/e2e/helpers.ts', 'docs/status.md')
        self.assertEqual(p['any'], 'false')
        self.assertEqual([p[k] for k in ('pages', 'e2e', 'versions0', 'pdf_edit', 'mail_down')], [''] * 5)
        self.assertEqual(p['why'], ['no spec added or changed'])

    def test_pages_specs_run_with_pages_on_and_the_rest_in_e2e(self):
        p = plan('tests/e2e/recover.spec.ts', 'tests/e2e/pages-crops.spec.ts', 'tests/e2e/pages.spec.ts')
        self.assertEqual(p['pages'], 'tests/e2e/pages-crops.spec.ts tests/e2e/pages.spec.ts')
        self.assertEqual(p['e2e'], 'tests/e2e/recover.spec.ts')
        self.assertEqual(p['any'], 'true')

    def test_the_timing_spec_is_not_repeated(self):
        p = plan('tests/e2e/pages.perf.spec.ts')
        self.assertEqual((p['any'], p['pages']), ('false', ''))
        self.assertIn('not repeated', p['why'][0])

    def test_specs_with_a_step_of_their_own_keep_it(self):
        p = plan('tests/e2e/pdf-edit.spec.ts', 'tests/e2e/mail-down.spec.ts', 'tests/e2e/merge.spec.ts')
        self.assertEqual(p['pdf_edit'], 'tests/e2e/pdf-edit.spec.ts')
        self.assertEqual(p['mail_down'], 'tests/e2e/mail-down.spec.ts')
        self.assertEqual(p['e2e'], 'tests/e2e/merge.spec.ts')
        self.assertEqual(p['versions0'], 'tests/e2e/merge.spec.ts')

    def test_a_spec_outside_the_browser_tests_is_not_one(self):
        self.assertEqual(plan('tests/ui-shots.spec.ts', 'apps/web/lib/visual.test.ts')['any'], 'false')


class Fallback(unittest.TestCase):
    """Whatever goes wrong, everything runs, and the reason is given."""

    def answer(self, base, map_path=MAP, cwd=ROOT):
        old = os.getcwd()
        os.chdir(cwd)
        try:
            return areas.answer(map_path, base)
        finally:
            os.chdir(old)

    def test_a_base_git_does_not_have_runs_everything(self):
        out = self.answer('0' * 40)
        self.assertEqual(out[:4], ['full=true', 'e2e=all', 'sandbox=all', 'check=all'])
        self.assertIn('could not tell what changed, so everything', out[5])

    def test_no_merge_base_runs_everything(self):
        # A shallow clone of one commit: its parent, the base, is not there.
        with tempfile.TemporaryDirectory() as d:
            run = lambda *a: subprocess.run(a, cwd=d, check=True, capture_output=True)
            run('git', 'init', '-q')
            run('git', '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'one')
            base = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=d, capture_output=True, text=True).stdout.strip()
            shallow = os.path.join(d, 'shallow')
            run('git', '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'two')
            run('git', 'clone', '-q', '--depth=1', f'file://{d}', shallow)
            out = self.answer(base, cwd=shallow)
        self.assertEqual(out[:3], ['full=true', 'e2e=all', 'sandbox=all'])

    def test_a_map_that_cannot_be_read_runs_everything(self):
        out = self.answer('HEAD', map_path='/nonexistent/test-areas.yml')
        self.assertEqual(out[:3], ['full=true', 'e2e=all', 'sandbox=all'])

    def test_a_good_base_gives_an_answer(self):
        out = self.answer('HEAD')
        self.assertEqual(out[:4], ['full=false', 'e2e=none', 'sandbox=none', 'check=format'])

    def repeat(self, base, map_path=MAP):
        old = os.getcwd()
        os.chdir(ROOT)
        try:
            return areas.answer_repeat(map_path, base)
        finally:
            os.chdir(old)

    def test_repeat_with_a_good_base_says_no_specs(self):
        out = self.repeat('HEAD')
        self.assertEqual(out[:7], ['ok=true', 'pages=', 'e2e=', 'versions0=', 'pdf_edit=', 'mail_down=', 'any=false'])

    def test_repeat_that_cannot_tell_fails_rather_than_runs_nothing(self):
        out = self.repeat('0' * 40)
        self.assertEqual((out[0], out[6]), ('ok=false', 'any=false'))
        self.assertIn('could not tell what changed', out[8])


if __name__ == '__main__':
    unittest.main()
