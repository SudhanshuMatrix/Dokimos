#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
testdir=$(mktemp -d)
trap 'rm -rf "$testdir"' EXIT
javac -d "$testdir" src/android/ProctoringState.java tests/ProctoringStateTest.java src/android/IndexedRecords.java tests/IndexedRecordsTest.java
java -cp "$testdir" org.dokimos.exam.ProctoringStateTest

java -cp "$testdir" org.dokimos.exam.IndexedRecordsTest
