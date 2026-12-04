"""The selector (test-areas.py): what a change runs, and that it runs everything when unsure.

    python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""
import importlib.util
import os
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
        e2e, sandbox, _ = picks('docs/status.md', 'README.md')
        self.assertEqual((e2e, sandbox), ('none', 'none'))

    def test_a_change_to_the_ci_runs_everything(self):
        for f in ('.github/workflows/ci.yml', '.github/actions/changes/action.yml',
                  '.github/test-areas.yml', '.github/scripts/test-areas.py'):
            self.assertEqual(picks(f)[:2], ('all', 'all'), f)

    def test_pages_only_runs_the_pages_specs(self):
        e2e, sandbox, _ = picks('apps/web/lib/pages/far.ts', 'apps/web/app/next/pages.css')
        self.assertEqual(sandbox, 'none')
        specs = e2e.split()
        self.assertIn('tests/e2e/pages.perf.spec.ts', specs)
        self.assertTrue(all(os.path.basename(s).startswith('pages') for s in specs))

    def test_pages_modules_the_editor_loads_are_shared(self):
        self.assertEqual(picks('apps/web/lib/pages/settle.ts')[0], 'all')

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
        self.assertEqual(picks('playwright.config.ts')[:2], ('all', 'all'))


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
        self.assertEqual(out[:3], ['full=true', 'e2e=all', 'sandbox=all'])
        self.assertIn('could not tell what changed, so everything', out[4])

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
        self.assertEqual(out[:3], ['full=false', 'e2e=none', 'sandbox=none'])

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
