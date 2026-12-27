#!/usr/bin/env python3
"""Genera el JSON local a partir del CSV de Open Data Salud (Colombia)."""
import argparse
import csv
import hashlib
import io
import json
import re
from pathlib import Path

def generate(raw):
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
    required = {"COD_3", "DESCRIPCION_COD_3", "COD_4", "DESCRIPCION_COD_4"}
    if not required.issubset(reader.fieldnames or []):
        raise ValueError("El CSV no contiene las columnas requeridas")
    entries = {}
    count = 0
    def add(code, label):
        label = (label or "").strip()
        if not re.fullmatch(r"[A-Z]\d{2}(?:\.[0-9A-Z])?", code) or not label:
            raise ValueError(f"Entrada inválida: {code!r}")
        if code in entries and entries[code] != label:
            raise ValueError(f"Descripción contradictoria para {code}")
        entries[code] = label
    for row in reader:
        count += 1
        if None in row or any(row.get(k) is None for k in required):
            raise ValueError(f"Fila incompleta: {count}")
        c3 = row["COD_3"].strip().upper()
        c4 = row["COD_4"].strip().upper().replace(".", "")
        if c4 == c3 + "X":
            add(c3, row["DESCRIPCION_COD_4"] or row["DESCRIPCION_COD_3"])
        else:
            add(c3, row["DESCRIPCION_COD_3"])
            if c4 != c3:
                add(c4[:3] + "." + c4[3:] if len(c4) == 4 else c4, row["DESCRIPCION_COD_4"])
    if not {"R51", "I10", "E11.9"}.issubset(entries):
        raise ValueError("Faltan códigos esperados; revisá el origen")
    blob = hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest()
    return {
        "schema": 1,
        "source": "Open Data Salud (Colombia); edición argentina no verificada.",
        "sourceUrl": "https://github.com/proyais/openDataSalud/blob/master/cie10/catalogo.csv",
        "sourceBlobSha": blob,
        "sourceRows": count,
        "notes": "Descripciones de origen. Punto agregado a subcategorías; X de relleno retirada cuando corresponde.",
        "entries": sorted(entries.items()),
    }

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    data = generate(args.csv.read_bytes())
    with args.output.open("x", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    print(f"{len(data['entries'])} códigos. Huella del CSV: {data['sourceBlobSha']}")

if __name__ == "__main__":
    main()
