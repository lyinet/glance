# Default to the original ten rounds. Focused runs use -v rounds=11 or 12.
function fail() {
    print "Invalid wordbook data / 生词基准数据无效 / 生詞基準資料無效", NR > "/dev/stderr"
    invalid = 1
    exit 1
}
function median(key, col,    i, j, x, sorted) {
    for (i = 1; i <= rounds; i++) {
        x = sample[key, col, i]
        for (j = i; j > 1 && sorted[j - 1] > x; j--)
            sorted[j] = sorted[j - 1]
        sorted[j] = x
    }
    i = int((rounds + 1) / 2)
    return rounds % 2 ? sorted[i] : (sorted[i] + sorted[i + 1]) / 2
}
BEGIN {
    if (rounds == "") rounds = 10
    if (rounds !~ /^(10|11|12)$/) fail()
    count = split("JSON|CSV-6|CSV-6 plain|CSV-6 quotes|CSV-6 long|CSV-2|CSV-2 CRLF|CSV-2 quoted|CSV-2 Unicode|CSV-2 mixed|CSV-2 spaces|CSV-2 case|JSON-90% local|JSON tags|JSON tags-90%|JSON reverse|CSV-2 + 10k|CSV-2 1×10k|CSV-2 alternate|CSV-2 overlap|CSV-2 stride|CSV-2 dense|CSV-2 desc|CSV-2 sparse|JSON + disk", names, /[|]/)
    if (rounds == 11) count = split("CSV-2 stride|CSV-2 dense|CSV-2 sparse", names, /[|]/)
    if (rounds == 12) count = split("CSV-2|CSV-2 CRLF|CSV-2 quoted|CSV-2 stride|CSV-2 dense|CSV-2 sparse", names, /[|]/)
    split("preview confirm total", phases, " ")
    for (i = 1; i <= count; i++)
        for (j = 1; j <= 3; j++)
            expected[names[i], phases[j]] = 1
}
$1 == "round" {
    if (NF != 3 || $2 !~ /^([1-9]|1[0-2])$/ || $2+0 > rounds || $3 !~ /^(compare|self)$/ || seen[$3, $2]++) fail()
    round = $2
    mode = $3
    next
}
/ (preview|confirm|total) +/ || /×$/ {
    if (!round || NF < 10 || $(NF-6) != "/" || $(NF-4) != "→" || $(NF-2) != "/" || $NF !~ /^[0-9]+[.][0-9]+×$/) fail()
    label = $1
    for (i = 2; i <= NF-9; i++) label = label " " $i
    phase = $(NF-8)
    key = mode SUBSEP label SUBSEP phase
    if (!((label, phase) in expected) || recorded[key, round]++) fail()
    for (i = 1; i <= 4; i++) {
        x = $(NF-9+2*i)
        if (x !~ /^[0-9]+[.][0-9]+$/ || x+0 <= 0) fail()
        sample[key, i, round] = x+0
        if (i % 2 == 0 && x+0 < sample[key, i-1, round]) fail()
        if (i > 2 && x+0 < sample[key, i-2, round]) wins[key, i-2]++
    }
    rows++
}
END {
    if (invalid) exit 1
    if (rows != 2 * rounds * count * 3) fail()
    print rounds " × p50/p95 (ms) · ratio / 倍率 / 倍率 · faster rounds / 下降轮数 / 下降輪數"
    for (i = 1; i <= count; i++) {
        for (j = 1; j <= 3; j++) {
            for (m = 1; m <= 2; m++) {
                mode = (m == 1 ? "compare" : "self")
                key = mode SUBSEP names[i] SUBSEP phases[j]
                a = median(key, 1)
                c = median(key, 3)
                printf "%-7s %-15s %-7s %.6f / %.6f → %.6f / %.6f   %.2f×   %d/%d\n", mode, names[i], phases[j], a, median(key, 2), c, median(key, 4), a/c, wins[key, 1], wins[key, 2]
            }
        }
    }
}
