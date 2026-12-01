package storage

import "testing"

func TestSQLSplitter(t *testing.T) {
	statements, err := splitSQL("-- before\n SELECT 'a;b', 'can''t;stop'; /* ignored; */ SELECT \"semi;colon\"; SELECT 'escaped\\\\value';")
	if err != nil || len(statements) != 3 {
		t.Fatalf("split=%v error=%v", statements, err)
	}
	if _, err = splitSQL("SELECT 'unterminated"); err == nil {
		t.Fatal("unterminated SQL accepted")
	}
}
