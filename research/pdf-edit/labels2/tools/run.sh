#!/bin/zsh
# usage: B=<build scratch dir> X=<extract scratch dir> ./run.sh   (builds: see README)
P=/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit
O=$P/labels2
run(){ node $(dirname $0)/label.mjs "$@" 2>&1 | grep -v -E "zoxide|^$|Please|If the|issues|Disable|compdef"; }
T=$(dirname $0)
run iclr-main $P/corpus2/iclr-main $B/iclr-main main $X/iclr-main.json $O/iclr-main.json
run amortized-evidence $P/corpus2/amortized-evidence $B/amortized-evidence manuscript $X/amortized-evidence.json $O/amortized-evidence.json
run copied-perturbed $P/corpus2/copied-perturbed $B/copied-perturbed main $X/copied-perturbed.json $O/copied-perturbed.json
run lind-jepa $P/corpus2/lind-jepa $B/lind-jepa arxiv $X/lind-jepa.json $O/lind-jepa.json
run adenkf $P/corpus2/heldout/adenkf $B/adenkf main $X/adenkf.json $O/heldout/adenkf.json held
run dawn-thermal $P/corpus2/heldout/dawn-thermal $B/dawn-thermal main $X/dawn-thermal.json $O/heldout/dawn-thermal.json held
