"""What a pull request runs, from the files it changes and .github/test-areas.yml.

    python3 .github/scripts/test-areas.py .github/test-areas.yml <base commit>

Run from the repository's root, with the base commit and HEAD fetched. Prints key=value lines for
$GITHUB_OUTPUT:
  full     true when everything is to run (also when what changed cannot be told)
  e2e      all | none | the spec files to run, space-separated
  sandbox  all | none | the sandbox test files to run, space-separated
  why      (several lines) each changed file and the rule that decided it, or why everything runs

Whatever goes wrong (no merge base in a shallow clone, a git error, a map that cannot be read), the
answer is everything, never nothing, and `why` says what went wrong.
"""
import os
import re
import subprocess
import sys

try:
    import yaml
except ImportError:  # answer() then says so, and everything runs
    yaml = None


def glob_re(glob: str) -> re.Pattern:
    """A path glob: ** is any number of folders, * anything but /, ? one character but /."""
    out = ''
    i = 0
    while i < len(glob):
        if glob.startswith('**/', i):
            out += '(?:.*/)?'
            i += 3
        elif glob.startswith('**', i):
            out += '.*'
            i += 2
        elif glob[i] == '*':
            out += '[^/]*'
            i += 1
        elif glob[i] == '?':
            out += '[^/]'
            i += 1
        else:
            out += re.escape(glob[i])
            i += 1
    return re.compile(out + r'\Z')


def decide(spec: dict, files: list[str]):
    rules = [(r, [(p, glob_re(p)) for p in r['paths']]) for r in spec['rules']]
    e2e: set | str = set()
    sandbox: set | str = set()
    why = []
    for f in files:
        rule, path = next(
            ((r, p) for r, pats in rules for p, rx in pats if rx.match(f)), (None, None)
        )
        r_e2e = rule['e2e'] if rule else 'all'
        r_sandbox = rule['sandbox'] if rule else 'all'
        why.append(
            f'{f}: {path} -> browser {r_e2e}, sandbox {r_sandbox}'
            if rule
            else f'{f}: no rule, so everything'
        )
        if r_e2e == 'all' or e2e == 'all':
            e2e = 'all'
        elif r_e2e != 'none':
            e2e |= set(r_e2e)
        if r_sandbox == 'all' or sandbox == 'all':
            sandbox = 'all'
        elif r_sandbox != 'none':
            sandbox |= set(r_sandbox)
    if e2e != 'all':
        pats = [glob_re(g) for name in e2e for g in spec['groups'][name]]
        e2e = ' '.join(f for f in repo_files('tests/e2e') if any(p.match(f) for p in pats)) or 'none'
    if sandbox != 'all':
        dirs = [spec['sandbox'][a] for a in sandbox]
        sandbox = ' '.join(
            f for d in dirs for f in repo_files(d) if f.endswith('.sandbox.test.ts')
        ) or 'none'
    return e2e, sandbox, why


def repo_files(top: str) -> list[str]:
    """Every file under `top`, as a path from the repository's root, in order."""
    out = []
    for root, dirs, names in os.walk(top):
        dirs[:] = [d for d in dirs if d not in ('node_modules', '.next')]
        out += [os.path.join(root, n) for n in names]
    return sorted(out)


def changed_files(base: str) -> list[str]:
    """The files that differ between the merge base of `base` and HEAD, and HEAD."""
    git = lambda *a: subprocess.run(['git', *a], check=True, capture_output=True, text=True).stdout
    since = git('merge-base', base, 'HEAD').strip()
    return [f for f in git('diff', '--name-only', since, 'HEAD').splitlines() if f]


def answer(map_path: str, base: str) -> list[str]:
    """The lines for $GITHUB_OUTPUT."""
    try:
        spec = yaml.safe_load(open(map_path))
        files = changed_files(base)
        e2e, sandbox, why = decide(spec, files)
        full = 'false'
    except Exception as err:  # noqa: BLE001: any failure means test everything
        what = getattr(err, 'stderr', '') or str(err)
        e2e, sandbox, full = 'all', 'all', 'true'
        why = [f'could not tell what changed, so everything: {type(err).__name__}: {what}'.strip()]
    return [f'full={full}', f'e2e={e2e}', f'sandbox={sandbox}', 'why<<WHY', *why, 'WHY']


if __name__ == '__main__':
    print('\n'.join(answer(sys.argv[1], sys.argv[2])))
