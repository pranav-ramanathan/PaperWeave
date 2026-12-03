# Spike-3 tuning evaluation

Tuning gate passed kinds: cite, math, display. This is tuning evidence only; the sealed gate belongs to v-gate.

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 959 | 858 | 0 | 101 | 87.37% | 0.40% | 306/343 | pass |
| math | 996 | 676 | 0 | 320 | 64.91% | 0.38% | 337/520 | pass |
| display | 453 | 301 | 0 | 152 | 61.98% | 0.84% | 168/208 | pass |
| refusal | 163 | 163 | 0 | 0 | 97.70% | 2.30% | 0/0 | no |

## Comparison with results2

| Kind | results2 n/correct/wrong/refused | results3 n/correct/wrong/refused | Page not matched | Lookup refused |
| --- | --- | --- | ---: | ---: |
| cite | 959/782/0/177 | 959/858/0/101 | 0 | 101 |
| math | 996/612/0/384 | 996/676/0/320 | 0 | 320 |
| display | 453/299/0/154 | 453/301/0/152 | 0 | 152 |
| refusal | 163/163/0/0 | 163/163/0/0 | 0 | 0 |

The gate requires zero wrong in at least 381 clicks per kind and a Wilson 95% wrong upper bound below 1%. Refusals count in n. Refusal clicks are scored correct when refused, wrong when answered. Counts are corpus2 tuning labels only; the eight fixtures are separate layout and resolver regressions. Clicks are correlated and intervals are descriptive. No held-out paper source or label was read.

## iclr-main

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 356 | 349 | 0 | 7 | 96.00% | 1.07% | 142/144 | no |
| math | 264 | 236 | 0 | 28 | 85.10% | 1.43% | 118/130 | no |
| display | 144 | 59 | 0 | 85 | 33.28% | 2.60% | 36/60 | no |
| refusal | 49 | 49 | 0 | 0 | 92.73% | 7.27% | 0/0 | no |

Page matches: 107/107; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":107,"timingsMs":{"dockerStart":129.72304200000002,"latexmk":8713.179375,"synctexParse":122.89645799999926,"pdfjsTextExtraction":720.860541},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/iclr-main/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":107,"timingsMs":{"dockerStart":114.74316700000054,"latexmk":9005.296790999999,"synctexParse":120.88308300000062,"pdfjsTextExtraction":530.6732919999995},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/iclr-main/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## amortized-evidence

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 308 | 238 | 0 | 70 | 72.27% | 1.23% | 44/58 | no |
| math | 253 | 221 | 0 | 32 | 82.69% | 1.50% | 111/130 | no |
| display | 238 | 210 | 0 | 28 | 83.52% | 1.59% | 111/118 | no |
| refusal | 22 | 22 | 0 | 0 | 85.13% | 14.87% | 0/0 | no |

Page matches: 68/68; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":68,"timingsMs":{"dockerStart":112.61329200000182,"latexmk":5091.117750000001,"synctexParse":50.04329200000211,"pdfjsTextExtraction":312.8618750000023},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/amortized-evidence/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./manuscript.tex"]}},"marked":{"ok":true,"pages":68,"timingsMs":{"dockerStart":107.96770800000013,"latexmk":7408.811540999999,"synctexParse":40.850165999996534,"pdfjsTextExtraction":324.2347920000029},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/amortized-evidence/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./manuscript.tex"]}}}

## copied-perturbed

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 174 | 155 | 0 | 19 | 83.58% | 2.16% | 67/85 | no |
| math | 179 | 82 | 0 | 97 | 38.68% | 2.10% | 42/130 | no |
| display | 30 | 12 | 0 | 18 | 24.59% | 11.35% | 8/12 | no |
| refusal | 45 | 45 | 0 | 0 | 92.13% | 7.87% | 0/0 | no |

Page matches: 28/28; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":28,"timingsMs":{"dockerStart":119.63987500000076,"latexmk":9105.141958,"synctexParse":43.70324999999866,"pdfjsTextExtraction":278.6622500000012},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/copied-perturbed/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":28,"timingsMs":{"dockerStart":114.65912500000559,"latexmk":9040.733333000004,"synctexParse":53.647750000003725,"pdfjsTextExtraction":258.91587500000605},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/copied-perturbed/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## lind-jepa

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 121 | 116 | 0 | 5 | 90.69% | 3.08% | 53/56 | no |
| math | 300 | 137 | 0 | 163 | 40.12% | 1.26% | 66/130 | no |
| display | 41 | 20 | 0 | 21 | 34.25% | 8.57% | 13/18 | no |
| refusal | 47 | 47 | 0 | 0 | 92.44% | 7.56% | 0/0 | no |

Page matches: 18/18; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":18,"timingsMs":{"dockerStart":113.0254169999971,"latexmk":6428.964374999996,"synctexParse":14.638916000003519,"pdfjsTextExtraction":150.87733299999672},"passes":5,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/lind-jepa/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./arxiv.tex"]}},"marked":{"ok":true,"pages":18,"timingsMs":{"dockerStart":113.07420800000546,"latexmk":6641.062834000004,"synctexParse":15.041500000006636,"pdfjsTextExtraction":187.22900000000664},"passes":5,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/lind-jepa/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./arxiv.tex"]}}}

## article-basic

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 2/2; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":2,"timingsMs":{"dockerStart":117.04062499999418,"latexmk":1288.199416000003,"synctexParse":0.5409169999911683,"pdfjsTextExtraction":12.71074999999837},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/article-basic/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":2,"timingsMs":{"dockerStart":109.56366600000183,"latexmk":1607.684666000001,"synctexParse":0.5010000000038417,"pdfjsTextExtraction":10.651874999995925},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/article-basic/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## ams-multifile

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":114.9428329999937,"latexmk":4034.896000000008,"synctexParse":0.4299170000012964,"pdfjsTextExtraction":15.006708000000799},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/ams-multifile/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":102.89420799999789,"latexmk":4077.2034999999887,"synctexParse":0.4520420000044396,"pdfjsTextExtraction":10.40837500001362},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/ams-multifile/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## ieee-multifile

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":111.67229200000293,"latexmk":1405.4317080000037,"synctexParse":0.6222500000003492,"pdfjsTextExtraction":8.204041999997571},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/ieee-multifile/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":106.99766700000328,"latexmk":1573.0851669999975,"synctexParse":0.6171250000043074,"pdfjsTextExtraction":7.943041999998968},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/ieee-multifile/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-biblatex-subfiles

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 3/3; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":3,"timingsMs":{"dockerStart":116.2487919999985,"latexmk":4066.711209000001,"synctexParse":0.32474999999976717,"pdfjsTextExtraction":8.611707999996725},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-biblatex-subfiles/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":3,"timingsMs":{"dockerStart":106.62591699999757,"latexmk":3911.8727910000016,"synctexParse":0.339124999998603,"pdfjsTextExtraction":7.744917000003625},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-biblatex-subfiles/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-elsevier

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":106.66725000001315,"latexmk":1509.6318339999998,"synctexParse":0.3476670000090962,"pdfjsTextExtraction":9.06875000000582},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-elsevier/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":115.30433300000732,"latexmk":1835.4721250000002,"synctexParse":0.31679199999780394,"pdfjsTextExtraction":8.672666999991634},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-elsevier/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-llncs

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":110.59620800000266,"latexmk":1148.5266249999986,"synctexParse":0.2805839999928139,"pdfjsTextExtraction":7.326791999992565},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-llncs/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":110.59454099999857,"latexmk":1504.1801669999986,"synctexParse":0.2736250000016298,"pdfjsTextExtraction":8.80266699999629},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-llncs/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-tikz

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 2/2; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":2,"timingsMs":{"dockerStart":104.65670900000259,"latexmk":1998.3127079999977,"synctexParse":0.6860410000081174,"pdfjsTextExtraction":12.337041999999201},"passes":2,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-tikz/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":2,"timingsMs":{"dockerStart":113.09300000000803,"latexmk":2915.826000000001,"synctexParse":0.7190410000039265,"pdfjsTextExtraction":11.988458000007086},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-tikz/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-xelatex

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":107.02191699999094,"latexmk":2740.8672090000036,"synctexParse":0.2398749999993015,"pdfjsTextExtraction":7.328540999995312},"passes":2,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-xelatex/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-xelatex","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":110.40037499999744,"latexmk":2565.9822080000013,"synctexParse":0.212666999999783,"pdfjsTextExtraction":6.388833999997587},"passes":2,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3/builds/real-xelatex/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-xelatex","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## Resolver hand labels

Sentence same-piece wrong: **11 before → 4 after** (98 tuning hand clicks). Before is the published spike-1 tuning hand-label baseline, docs/pdf-edit-spike.md table (b), not a fresh execution of the old resolver; that uncommitted implementation has no HEAD version. After is resolvePoint on the plain build using eval.ts runPoint and same-piece score, without marker-truth clicks.

{
  "before": {
    "provenance": "docs/pdf-edit-spike.md table (b), tuning hand labels, same piece",
    "sentence": {
      "n": 98,
      "correct": 86,
      "wrong": 11,
      "refused": 1
    }
  },
  "after": {
    "cite": {
      "n": 20,
      "correct": 14,
      "wrong": 0,
      "refused": 6,
      "refusalReasons": {
        "pageNotMatched": 0,
        "lookupRefused": 6
      },
      "wilson95": {
        "correct": {
          "lower": 0.4810271816464765,
          "upper": 0.8545227551323956
        },
        "wrong": {
          "lower": 0,
          "upper": 0.16112515805281938
        }
      },
      "correctLower95": 0.4810271816464765,
      "wrongUpper95": 0.16112515805281938,
      "pieces": 12,
      "piecesCovered": 7,
      "gate": false
    },
    "math": {
      "n": 38,
      "correct": 25,
      "wrong": 1,
      "refused": 12,
      "refusalReasons": {
        "pageNotMatched": 0,
        "lookupRefused": 12
      },
      "wilson95": {
        "correct": {
          "lower": 0.4989210355178308,
          "upper": 0.7878758482004058
        },
        "wrong": {
          "lower": 0.004660587685768783,
          "upper": 0.1349487611595213
        }
      },
      "correctLower95": 0.4989210355178308,
      "wrongUpper95": 0.1349487611595213,
      "pieces": 28,
      "piecesCovered": 18,
      "gate": false
    },
    "display": {
      "n": 16,
      "correct": 10,
      "wrong": 0,
      "refused": 6,
      "refusalReasons": {
        "pageNotMatched": 0,
        "lookupRefused": 6
      },
      "wilson95": {
        "correct": {
          "lower": 0.38641040545502714,
          "upper": 0.8151876744113636
        },
        "wrong": {
          "lower": 0,
          "upper": 0.1936076805344365
        }
      },
      "correctLower95": 0.38641040545502714,
      "wrongUpper95": 0.1936076805344365,
      "pieces": 5,
      "piecesCovered": 4,
      "gate": false
    },
    "ref": {
      "n": 13,
      "correct": 11,
      "wrong": 1,
      "refused": 1,
      "refusalReasons": {
        "pageNotMatched": 0,
        "lookupRefused": 1
      },
      "wilson95": {
        "correct": {
          "lower": 0.5776536898051745,
          "upper": 0.9567418216419186
        },
        "wrong": {
          "lower": 0.013710421242556586,
          "upper": 0.3331395092109959
        }
      },
      "correctLower95": 0.5776536898051745,
      "wrongUpper95": 0.3331395092109959,
      "pieces": 12,
      "piecesCovered": 10,
      "gate": false
    },
    "heading": {
      "n": 20,
      "correct": 20,
      "wrong": 0,
      "refused": 0,
      "refusalReasons": {
        "pageNotMatched": 0,
        "lookupRefused": 0
      },
      "wilson95": {
        "correct": {
          "lower": 0.8388748419471806,
          "upper": 1
        },
        "wrong": {
          "lower": 0,
          "upper": 0.16112515805281938
        }
      },
      "correctLower95": 0.8388748419471806,
      "wrongUpper95": 0.16112515805281938,
      "pieces": 20,
      "piecesCovered": 20,
      "gate": false
    },
    "caption": {
      "n": 7,
      "correct": 6,
      "wrong": 0,
      "refused": 1,
      "refusalReasons": {
        "pageNotMatched": 0,
        "lookupRefused": 1
      },
      "wilson95": {
        "correct": {
          "lower": 0.4868721707256811,
          "upper": 0.9743203756552565
        },
        "wrong": {
          "lower": 5.551115123125783e-17,
          "upper": 0.35433043506668743
        }
      },
      "correctLower95": 0.4868721707256811,
      "wrongUpper95": 0.35433043506668743,
      "pieces": 6,
      "piecesCovered": 5,
      "gate": false
    },
    "sentence": {
      "n": 98,
      "correct": 93,
      "wrong": 4,
      "refused": 1,
      "refusalReasons": {
        "pageNotMatched": 0,
        "lookupRefused": 1
      },
      "wilson95": {
        "correct": {
          "lower": 0.8860754835396585,
          "upper": 0.9780126885959752
        },
        "wrong": {
          "lower": 0.015985249179476427,
          "upper": 0.1002882111363527
        }
      },
      "correctLower95": 0.8860754835396585,
      "wrongUpper95": 0.1002882111363527,
      "pieces": 65,
      "piecesCovered": 63,
      "gate": false
    },
    "refusal": {
      "n": 37,
      "correct": 37,
      "wrong": 0,
      "refused": 0,
      "refusalReasons": {
        "pageNotMatched": 0,
        "lookupRefused": 0
      },
      "wilson95": {
        "correct": {
          "lower": 0.9059421741627975,
          "upper": 1
        },
        "wrong": {
          "lower": 0,
          "upper": 0.09405782583720251
        }
      },
      "correctLower95": 0.9059421741627975,
      "wrongUpper95": 0.09405782583720251,
      "pieces": 0,
      "piecesCovered": 0,
      "gate": false
    }
  }
}

## Commands and checks

Evaluation: node --experimental-strip-types scripts/pdf-edit/eval2.ts --out /Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3 --check

The imported eval.ts build helper records exact Docker argv per build in the paper JSON. It uses docker create/start/wait/logs/rm with the same network-none, read-only, resource-limited sandbox flags as compile.ts; its latexmk wall time runs from start acknowledgement through docker wait (includes wait overhead). Pass counts count latexmk applying the pdf/xe/lualatex rule. PDF extraction and SyncTeX parsing are reused verbatim. Build logs and command metadata are captured in papers/*.json, then build directories are pruned to PDFs and .synctex.gz. Largest shift compares equal-string items at corresponding indices; text/count differences also invalidate a page.

- PASS 12 paper results; 4 tuning corpus2 papers
- PASS both builds succeeded on all papers
- PASS page comparisons cover every plain/marked page
- PASS four tuning label files scored
- PASS counts partition n
- PASS sentence before/after hand-label counts recorded
- PASS build artifacts contain only PDF and SyncTeX
- PASS prettier: {"command":["./node_modules/.bin/prettier","--check","scripts/pdf-edit/eval2.ts"],"exit":0,"output":"Checking formatting...\nAll matched files use Prettier code style!\n"}
- PASS eslint: {"command":["./node_modules/.bin/eslint","scripts/pdf-edit/eval2.ts"],"exit":0,"output":""}
- PASS tsc: {"command":["./node_modules/.bin/tsc","--ignoreConfig","--noEmit","--skipLibCheck","--allowImportingTsExtensions","--module","nodenext","--target","es2022","--types","node","scripts/pdf-edit/eval2.ts"],"exit":0,"output":""}

Outputs: summary.json, report.md, papers/<paper>.json, builds/<paper>/{plain,marked}/.

Rerun checks and evaluation: `node --experimental-strip-types scripts/pdf-edit/eval2.ts --out /Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results3 --check`
