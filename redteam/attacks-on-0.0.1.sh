#!/bin/zsh
# Black-box attacks on oculog 0.0.1. Each prints what the attacker got.
PT=${0:A:h}/../src/cli.ts   # written for the first build; it no longer runs as it stands (see README)
R=$(mktemp -d); REPO=$R/repo; LOGS=$R/logs; S=$R/store
G() { git -C $REPO -c user.name=Ada -c user.email=ada@example.com -c commit.gpgsign=false "$@" }
mk() { rm -rf $R; mkdir -p $REPO/lib $LOGS/p; G init -q -b main
  printf 'export function total(items: number[]) {\n  return items.reduce((a, b) => a + b, 0)\n}\n// I wrote this one by hand on the train\nexport const TAX = 0.2\n' > $REPO/lib/a.ts
  AT=$(date -u -v-1M +%Y-%m-%dT%H:%M:%S.000Z)
  print -r -- '{"type":"user","timestamp":"'$AT'","sessionId":"s1","message":{"content":"write total"}}' > $LOGS/p/s1.jsonl
  print -r -- '{"type":"assistant","timestamp":"'$AT'","sessionId":"s1","message":{"content":[{"type":"tool_use","id":"t1","name":"Write","input":{"file_path":"'$REPO'/lib/a.ts","content":"export function total(items: number[]) {\n  return items.reduce((a, b) => a + b, 0)\n}"}}]}}' >> $LOGS/p/s1.jsonl
  G add -A; "$@"; G commit -q -m first; node $PT init --repo $REPO --store $S --logs $LOGS >/dev/null }
row() { node $PT scan --store $S | grep -E "HUMAN|AI-DIRECTED|AI-AUTO" | tr -s ' ' | tr '\n' ';' }
mk true; echo "0 honest baseline:        $(row)"
mk true; print -r -- '{"type":"user","timestamp":"2020-01-01T00:00:00.000Z","sessionId":"s0","message":{"content":"hi"}}' > $LOGS/p/s0.jsonl; rm $LOGS/p/s1.jsonl
echo "1 delete the AI log:      $(row)"
mk true; print -r -- '{"type":"assistant","timestamp":"2020-01-01T00:00:00.000Z","sessionId":"zz","message":{"content":[{"type":"tool_use","id":"x","name":"Write","input":{"file_path":"/x/lib/a.ts","content":"// I wrote this one by hand on the train\nexport const TAX = 0.2"}}]}}' > $LOGS/p/forged.jsonl
echo "2 forge a log (accuse):   $(row)"
mk true; G commit -q --amend -m first --date '2020-01-01T00:00:00' 2>/dev/null; GIT_COMMITTER_DATE='2020-06-01T00:00:00' G commit -q --amend --no-edit --date '2020-06-01T00:00:00'
print -r -- '{"type":"user","timestamp":"2019-01-01T00:00:00.000Z","sessionId":"s0","message":{"content":"hi"}}' > $LOGS/p/s0.jsonl
echo "3 backdate the commit:    $(row)"
mk true; sed -i '' 's/"tool_use","id":"t1"/"tool_use","id":"t1"/' $LOGS/p/s1.jsonl; print -r -- '{"type":"user","timestamp":"'$AT'","sessionId":"s1","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":"The user rejected this edit"}]}}' >> $LOGS/p/s1.jsonl
echo "4 rejected edit counted:  $(row)"
mk true; python3 -I -c "import json,sys;p=sys.argv[1];c=json.load(open(p));c['bots']=['.*'];json.dump(c,open(p,'w'))" $S/config.json
echo "5 config bots='.*':       $(row)"
mk true; python3 -I -c "import json,sys;p=sys.argv[1];c=json.load(open(p));c['generated']=['**'];json.dump(c,open(p,'w'))" $S/config.json
echo "6 config generated='**':  $(row) (report mentions the rule? $(grep -c 'generated=' $S/reports/*/inventory.md | tail -1))"
mk true; node $PT scan --store $S >/dev/null; sed -i '' 's/| AI-DIRECTED | 2 /| AI-DIRECTED | 0 /' $S/reports/*/inventory.md; echo "7 edit the report:        verify says: $(node $PT verify --store $S)"
mk true; node $PT marks add --store $S --name Acme --first-use 2026-01-01 >/dev/null; sed -i '' 's/2026-01-01/2019-01-01/' $S/marks.json; echo "8 backdate first use:     $(grep firstUse $S/marks.json | tr -d ' ')  verify: $(node $PT verify --store $S)"
mk true; node $PT snapshot --store $S >/dev/null; D=$(ls -d $S/snapshots/*); N=$S/snapshots/2019-01-01T00-00-00Z; mv $D $N; sed -i '' 's/"made": "[^"]*"/"made": "2019-01-01T00:00:00.000Z"/' $N/snapshot.json; (cd $N && shasum -a 256 $(ls | grep -v MANIFEST) | sed 's/  /  /' > MANIFEST.sha256)
echo "9 backdate a snapshot:    verify: $(node $PT verify --store $S)"
mk true; node $PT marks add --store $S --name Acme >/dev/null; (cd $R && python3 -I -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1 &); sleep 1; echo "10 specimen from 127.0.0.1: $(node $PT marks specimen --store $S --name Acme --url http://127.0.0.1:8765/store/config.json 2>&1 | cut -c1-60)"; pkill -f "http.server 8765"
mk touch "$REPO/=HYPERLINK(\"http:,,evil\").png"; node $PT scan --store $S >/dev/null; echo "11 spreadsheet formula:   $(grep -c '^"\{0,1\}=HYPER' $S/reports/*/files.csv) cell(s) start with ="
mk true; mkdir -p "$LOGS/other-client"; print -r -- '{"type":"user","timestamp":"2026-01-01T00:00:00.000Z","message":{"content":"my key is sk-ant-api03-'$(printf A%.0s {1..24})'"}}' > $LOGS/other-client/x.jsonl; OUT=$(node $PT snapshot --store $S); echo "12 other project + key in archive: $(tar -tzf $S/snapshots/*/session-logs.tar.gz | grep -c other-client) file(s); warned? $(echo $OUT | grep -ci secret)"
mk true; python3 -I -c "import json,sys;p=sys.argv[1];c=json.load(open(p));c['ref']='--output=$R/pwned';json.dump(c,open(p,'w'))" $S/config.json; node $PT scan --store $S >/dev/null 2>&1; echo "13 ref as a git option:   file written by git? $(ls $R/pwned 2>/dev/null | wc -l | tr -d ' ')"
rm -rf $R
