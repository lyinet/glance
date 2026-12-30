# Each run prints a mode marker, two headings and the simulated-model cases.
# Normalize reverse order before comparing. A same-source tie is not a win.
function fail() {
    bad = 1
    print "Invalid OCR data / OCR 数据无效 / OCR 資料無效", NR > "/dev/stderr"
    exit 1
}

BEGIN {
    if (rounds == "") rounds = 9
    if (rounds !~ /^(9|1[0-2])$/) fail()
    cases = rounds == 12 ? 35 : (rounds == 11 ? 33 : (rounds == 10 ? 29 : 25))
}

function record(side, value,    pair, q) {
    if (value !~ /^[0-9]+\.[0-9]+\/[0-9]+\.[0-9]+$/) fail()
    split(value, pair, "/")
    if (pair[1] + 0 <= 0 || pair[1] + 0 > pair[2] + 0) fail()
    for (q = 1; q <= 2; q++) times[side, $1, q, round] = pair[q] + 0
}

function median(side, label, q,    i, j, sorted, value) {
    for (i = 1; i <= rounds; i++) {
        value = times[side, label, q, i]
        for (j = i; j > 1 && sorted[j - 1] > value; j--) sorted[j] = sorted[j - 1]
        sorted[j] = value
    }
    # With an odd number of runs both indices select the middle value.
    return (sorted[int((rounds + 1) / 2)] + sorted[int(rounds / 2) + 1]) / 2
}

function wins(a, b, label, q,    n, i) {
    for (i = 1; i <= rounds; i++) n += times[b, label, q, i] < times[a, label, q, i]
    return n
}

$1 == "@" {
    if (NF != 3 || $2 !~ /^([1-9]|1[0-2])$/ || $2 + 0 > rounds || $3 !~ /^(ab|ba|aa|left|right)$/) fail()
    if (runs && rows != cases) fail()
    round = $2
    mode = $3
    if (seen[mode, round]++) fail()
    runs++
    rows = 0
    next
}
$1 == "p50/p95" || $1 == "Simulated" { next }
{
    if (!runs || ++rows > cases) fail()
    if (runs == 1) {
        if (names[$1]++) fail()
        labels[rows] = $1
    }
    if ($1 != labels[rows]) fail()
    if (mode == "left" || mode == "right") {
        if (NF != 2) fail()
        record(mode, $2)
    } else {
        if (NF != 4 || $3 != "→") fail()
        record(mode "1", mode == "ba" ? $4 : $2)
        record(mode "2", mode == "ba" ? $2 : $4)
    }
}
END {
    if (bad) exit 1
    if (runs != rounds * 5 || rows != cases) fail()
    print rounds " × p50/p95 ns (101 × 128) · B < A / B 更快轮数 / B 較快輪數"
    print "ab / ba / aa / split · Forward, reverse, same, separate builds / 正向、反向、同版、分开编译 / 正向、反向、同版、分開編譯"
    split("ab ba aa split", modes, " ")
    for (i = 1; i <= rows; i++) {
        label = labels[i]
        for (m = 1; m <= 4; m++) {
            mode = modes[m]
            a = mode == "split" ? "left" : mode "1"
            b = mode == "split" ? "right" : mode "2"
            printf "%s %s %.2f/%.2f → %.2f/%.2f %d/%d\n", label, mode, \
                median(a, label, 1), median(a, label, 2), median(b, label, 1), median(b, label, 2), \
                wins(a, b, label, 1), wins(a, b, label, 2)
        }
    }
}
