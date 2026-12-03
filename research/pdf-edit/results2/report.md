# Spike-2 tuning evaluation

Tuning gate passed kinds: cite, math, display. This is tuning evidence only; the sealed gate belongs to u-gate.

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 959 | 782 | 0 | 177 | 78.96% | 0.40% | 270/343 | pass |
| math | 996 | 612 | 0 | 384 | 58.38% | 0.38% | 302/520 | pass |
| display | 453 | 299 | 0 | 154 | 61.52% | 0.84% | 169/208 | pass |
| refusal | 163 | 163 | 0 | 0 | 97.70% | 2.30% | 0/0 | no |

The gate requires zero wrong in at least 381 clicks per kind and a Wilson 95% wrong upper bound below 1%. Refusals count in n. Refusal clicks are scored correct when refused, wrong when answered. Counts are corpus2 tuning labels only; the eight fixtures are separate layout and resolver regressions. Clicks are correlated and intervals are descriptive. No held-out paper source or label was read.

## iclr-main

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 356 | 277 | 0 | 79 | 73.21% | 1.07% | 108/144 | no |
| math | 264 | 189 | 0 | 75 | 65.87% | 1.43% | 93/130 | no |
| display | 144 | 51 | 0 | 93 | 28.08% | 2.60% | 33/60 | no |
| refusal | 49 | 49 | 0 | 0 | 92.73% | 7.27% | 0/0 | no |

Page matches: 67/107; largest paired-item shift on unmatched pages: 352.89630214699986 pt.

Builds: {"plain":{"ok":true,"pages":107,"timingsMs":{"dockerStart":1197.055,"latexmk":6380.119666,"synctexParse":119.74454100000003,"pdfjsTextExtraction":728.3707910000003},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/iclr-main/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":107,"timingsMs":{"dockerStart":128.9867090000007,"latexmk":6569.459417,"synctexParse":116.79574999999932,"pdfjsTextExtraction":472.53891699999986},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/iclr-main/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## amortized-evidence

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 308 | 236 | 0 | 72 | 71.59% | 1.23% | 43/58 | no |
| math | 253 | 213 | 0 | 40 | 79.19% | 1.50% | 107/130 | no |
| display | 238 | 210 | 0 | 28 | 83.52% | 1.59% | 110/118 | no |
| refusal | 22 | 22 | 0 | 0 | 85.13% | 14.87% | 0/0 | no |

Page matches: 67/68; largest paired-item shift on unmatched pages: 4.661000000000001 pt.

Builds: {"plain":{"ok":true,"pages":68,"timingsMs":{"dockerStart":123.6237919999985,"latexmk":3890.929165999998,"synctexParse":55.72087499999907,"pdfjsTextExtraction":289.47654200000034},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/amortized-evidence/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./manuscript.tex"]}},"marked":{"ok":true,"pages":68,"timingsMs":{"dockerStart":120.18108399999983,"latexmk":5324.300459000002,"synctexParse":44.82058299999699,"pdfjsTextExtraction":269.6451249999991},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/amortized-evidence/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./manuscript.tex"]}}}

## copied-perturbed

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 174 | 155 | 0 | 19 | 83.58% | 2.16% | 67/85 | no |
| math | 179 | 82 | 0 | 97 | 38.68% | 2.10% | 42/130 | no |
| display | 30 | 17 | 0 | 13 | 39.20% | 11.35% | 12/12 | no |
| refusal | 45 | 45 | 0 | 0 | 92.13% | 7.87% | 0/0 | no |

Page matches: 28/28; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":28,"timingsMs":{"dockerStart":122.66033299999981,"latexmk":6893.414292000001,"synctexParse":38.14662500000122,"pdfjsTextExtraction":273.07016699999804},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/copied-perturbed/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":28,"timingsMs":{"dockerStart":132.58995800000412,"latexmk":6964.097000000002,"synctexParse":36.780165999996825,"pdfjsTextExtraction":231.08895800000028},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/copied-perturbed/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## lind-jepa

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 121 | 114 | 0 | 7 | 88.54% | 3.08% | 52/56 | no |
| math | 300 | 128 | 0 | 172 | 37.20% | 1.26% | 60/130 | no |
| display | 41 | 21 | 0 | 20 | 36.48% | 8.57% | 14/18 | no |
| refusal | 47 | 47 | 0 | 0 | 92.44% | 7.56% | 0/0 | no |

Page matches: 15/18; largest paired-item shift on unmatched pages: 160.57205466875007 pt.

Builds: {"plain":{"ok":true,"pages":18,"timingsMs":{"dockerStart":123.3951670000024,"latexmk":5284.9360000000015,"synctexParse":16.612374999996973,"pdfjsTextExtraction":149.89979199999652},"passes":5,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/lind-jepa/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./arxiv.tex"]}},"marked":{"ok":true,"pages":18,"timingsMs":{"dockerStart":117.16133300000365,"latexmk":5484.496207999997,"synctexParse":16.133709000001545,"pdfjsTextExtraction":146.01033300000563},"passes":5,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/lind-jepa/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./arxiv.tex"]}}}

## article-basic

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 2/2; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":2,"timingsMs":{"dockerStart":119.06212500000402,"latexmk":1030.6275000000023,"synctexParse":0.6677090000011958,"pdfjsTextExtraction":13.272665999997116},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/article-basic/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":2,"timingsMs":{"dockerStart":112.34937499999796,"latexmk":1377.182249999998,"synctexParse":0.4933339999988675,"pdfjsTextExtraction":9.81720900000073},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/article-basic/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## ams-multifile

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":121.30400000000373,"latexmk":3451.6595830000006,"synctexParse":0.42279200000484707,"pdfjsTextExtraction":10.020958000000974},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/ams-multifile/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":115.41666699999769,"latexmk":3435.256625000002,"synctexParse":0.39875000000029104,"pdfjsTextExtraction":9.488915999994788},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/ams-multifile/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## ieee-multifile

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":119.21258400000079,"latexmk":1210.7811250000013,"synctexParse":0.617500000007567,"pdfjsTextExtraction":23.284625000000233},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/ieee-multifile/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":107.5894580000022,"latexmk":1206.0637500000012,"synctexParse":0.7404999999998836,"pdfjsTextExtraction":15.220082999992883},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/ieee-multifile/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-biblatex-subfiles

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 3/3; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":3,"timingsMs":{"dockerStart":114.38525000000664,"latexmk":3252.7986669999955,"synctexParse":0.3795419999951264,"pdfjsTextExtraction":11.276790999996592},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-biblatex-subfiles/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":3,"timingsMs":{"dockerStart":99.0096249999915,"latexmk":2534.7267079999874,"synctexParse":0.34858299999905284,"pdfjsTextExtraction":8.645834000009927},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-biblatex-subfiles/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-elsevier

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":111.158792000002,"latexmk":1257.9982089999976,"synctexParse":0.296875,"pdfjsTextExtraction":8.497415999998339},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-elsevier/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":114.32108399999561,"latexmk":1693.124834000002,"synctexParse":0.38329099999100436,"pdfjsTextExtraction":9.046082999993814},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-elsevier/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-llncs

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":110.74970800000301,"latexmk":1094.7359589999978,"synctexParse":0.31362499999522697,"pdfjsTextExtraction":10.784541999993962},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-llncs/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":107.44545899999503,"latexmk":1404.2195420000062,"synctexParse":0.33129200000257697,"pdfjsTextExtraction":7.595000000001164},"passes":4,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-llncs/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-tikz

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 2/2; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":2,"timingsMs":{"dockerStart":113.90899999999965,"latexmk":1946.2842079999973,"synctexParse":0.6902079999999842,"pdfjsTextExtraction":11.653666999991401},"passes":2,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-tikz/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":2,"timingsMs":{"dockerStart":110.67258399999992,"latexmk":2825.638417000009,"synctexParse":0.7099999999918509,"pdfjsTextExtraction":13.330541999996058},"passes":3,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-tikz/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-pdf","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

## real-xelatex

| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| cite | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| math | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| display | 0 | 0 | 0 | 0 | — | — | 0/0 | no |
| refusal | 0 | 0 | 0 | 0 | — | — | 0/0 | no |

Page matches: 1/1; largest paired-item shift on unmatched pages: 0 pt.

Builds: {"plain":{"ok":true,"pages":1,"timingsMs":{"dockerStart":109.6339580000058,"latexmk":2817.3717909999978,"synctexParse":0.212708000006387,"pdfjsTextExtraction":7.473791999989771},"passes":2,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-xelatex/plain:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-xelatex","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}},"marked":{"ok":true,"pages":1,"timingsMs":{"dockerStart":117.77387499999895,"latexmk":2507.6891250000044,"synctexParse":0.22208399999362882,"pdfjsTextExtraction":5.903209000010975},"passes":2,"command":{"create":["docker","create","--network","none","--read-only","--tmpfs","/tmp:rw,size=64m","--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","256","--memory","1g","--cpus","1","--user","501:20","-v","/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/results2/builds/real-xelatex/marked:/work","-w","/work","-e","HOME=/tmp","-e","TEXMFVAR=/tmp/texmf-var","-e","max_print_line=10000","paperweave-tex","timeout","-s","KILL","180","latexmk","-norc","-cd","-xelatex","-no-shell-escape","-bibtex-cond","-interaction=nonstopmode","-file-line-error","-synctex=1","./main.tex"]}}}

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

Evaluation: node --experimental-strip-types scripts/pdf-edit/eval2.ts --check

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

Rerun checks and evaluation: `node --experimental-strip-types scripts/pdf-edit/eval2.ts --check`
