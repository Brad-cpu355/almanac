"""Restore-check D1 SQL, preserving embedded NULs in SQL text literals."""
import pathlib
import sqlite3
import sys

def normalize(sql):
    out=[]
    i=0
    while i<len(sql):
        if sql.startswith("--",i):
            j=sql.find("\n",i)
            j=len(sql) if j<0 else j
            out.append(sql[i:j]); i=j; continue
        if sql.startswith("/*",i):
            j=sql.index("*/",i)+2
            out.append(sql[i:j]); i=j; continue
        if sql[i] in ('"', '`', '['):
            start=i; end=']' if sql[i]=='[' else sql[i]; i+=1
            while i<len(sql):
                if sql[i]==end:
                    i+=1
                    if end!=']' and i<len(sql) and sql[i]==end:
                        i+=1; continue
                    break
                i+=1
            out.append(sql[start:i]); continue
        if sql[i]!="'":
            out.append(sql[i]); i+=1; continue
        start=i; i+=1; value=[]
        while i<len(sql):
            if sql[i]=="'":
                i+=1
                if i<len(sql) and sql[i]=="'":
                    value.append("'"); i+=1; continue
                break
            value.append(sql[i]); i+=1
        else:
            raise ValueError("Unterminated SQL literal")
        v="".join(value)
        if "\x00" in v:
            out.append("CAST(X'"+v.encode("utf-8").hex()+"' AS TEXT)")
        else:
            out.append(sql[start:i])
    result="".join(out)
    if "\x00" in result:
        raise ValueError("NUL outside supported SQL text literal")
    return result

def verify(path):
    raw=path.read_bytes()
    normalized=normalize(raw.decode("utf-8"))
    db=sqlite3.connect(":memory:")
    db.executescript(normalized)
    assert db.execute("PRAGMA integrity_check").fetchall()==[("ok",)]
    assert db.execute("SELECT count(*) FROM sqlite_master WHERE type='table'").fetchone()[0]>0
    # Only replace the export after successful restore verification.
    path.write_bytes(normalized.encode("utf-8"))
    print("Restore and integrity verification passed.")

if __name__=="__main__":
    sample="CREATE TABLE t(v TEXT); INSERT INTO t VALUES('a\x00b''c');"
    db=sqlite3.connect(":memory:")
    db.executescript(normalize(sample))
    assert db.execute("SELECT v FROM t").fetchone()[0]=="a\x00b'c"
    verify(pathlib.Path(sys.argv[1]))
