#!/usr/bin/env python3
"""
Hàm Rồng English Hub — Universal Global Success .docx Importer (Grades 10, 11, 12)
===================================================================================
Parses standardized Global Success supplementary .docx packs (6 parts: Vocabulary,
Grammar, Listening, Reading, Writing, Speaking + Answer Key, Tapescripts, Samples)
into clean JSON files ready for the static web app, and updates `data/grades.json`.

Usage:
  # Import all Grade 11 Units 4..10 from default paths
  python scripts/import_docx.py --batch-grade11

  # Import any single future .docx (e.g., Grade 10 Unit 1, Grade 11 Unit 1, Grade 12 Unit 3)
  python scripts/import_docx.py --docx path/to/Unit_1.docx --grade 10 --unit 1 --audio audio/grade10/Unit_1.mp3
"""

import argparse
import html
import json
import os
import re
import shutil
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import docx
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph


# ---------------------------------------------------------------------------
# Helpers: Rich text extraction (preserving <u>, <strong>, <em> safely)
# ---------------------------------------------------------------------------

def paragraph_to_rich_html(p: Paragraph) -> str:
    """Convert a python-docx Paragraph into clean HTML preserving underline/bold/italic."""
    parts: List[str] = []
    for run in p.runs:
        txt = run.text
        if not txt:
            continue
        escaped = html.escape(txt)
        if run.underline:
            escaped = f'<u class="u-hl">{escaped}</u>'
        if run.bold:
            escaped = f"<strong>{escaped}</strong>"
        if run.italic:
            escaped = f"<em>{escaped}</em>"
        parts.append(escaped)
    res = "".join(parts)
    # Merge adjacent identical tags (e.g. </u><u class="u-hl">)
    res = re.sub(r'</u><u class="u-hl">', "", res)
    res = re.sub(r"</strong><strong>", "", res)
    res = re.sub(r"</em><em>", "", res)
    return res.strip()


def clean_text(s: str) -> str:
    s = s.replace("\u00a0", " ")
    s = re.sub(r"[ \t]+", " ", s)
    return s.strip()


def split_word_ipa(raw: str) -> Tuple[str, str, str]:
    """
    Parse cell like:
      'ancestor (n) /ˈænsestə(r)/'
      'honour (v/n) /ˈɒnə(r)/'
      'call for /kɔːl fɔː(r)/'
      'cultural exchange (n) /ˈkʌltʃərəl ɪksˈtʃeɪndʒ/'
    Returns: (word, pos, ipa)
    """
    text = clean_text(raw.replace("\n", " "))

    # 1. Extract POS first so slashes inside (v/n) or (n/adj) never break IPA regex
    pos = ""
    pos_match = re.search(
        r"\(\s*(n/v|v/n|n/adj|adj/n|v/adj|adj/v|n|v|adj|adv|prep|conj|phr\s*v|phr)\s*\)",
        text,
        re.IGNORECASE,
    )
    if pos_match:
        pos = clean_text(pos_match.group(1))
        text = clean_text(text[: pos_match.start()] + " " + text[pos_match.end() :])

    # 2. Now extract IPA cleanly
    ipa = ""
    ipa_match = re.search(r"/[^/]+/", text)
    if ipa_match:
        ipa = ipa_match.group(0).strip()
        word = clean_text(text[: ipa_match.start()] + " " + text[ipa_match.end() :])
    else:
        word = clean_text(text)

    return word, pos, ipa


def parse_numbered_key_line(line: str) -> Dict[int, str]:
    """
    Parse lines like:
      '• Ex A: 1. eye-opening   2. scholarship   3. stability   4. representative   5. cultural exchange'
      '• Listening Section 1: 1. 22nd   2. 8:00   3. ASEAN   4. bamboo   5. student'
      '• Reading Passage 2 (Q9–18): 9. C   10. B   11. B ...'
    Returns {1: 'eye-opening', 2: 'scholarship', ...}
    """
    # Strip leading label up to first colon before a numbered item
    m = re.search(r":\s*(?=\d+\.)", line)
    body = line[m.end() :].strip() if m else line.strip()
    # Split on number + dot + space (using lookahead)
    matches = list(re.finditer(r"(?:^|\s)(\d+)\.\s+", body))
    result: Dict[int, str] = {}
    for idx, match in enumerate(matches):
        num = int(match.group(1))
        start = match.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(body)
        val = clean_text(body[start:end])
        result[num] = val
    return result


def parse_inline_options(lines: List[str]) -> Dict[str, str]:
    """
    Parse MCQ options across 1, 2, or 4 lines.
    Handles tabs or multiple spaces separating A., B., C., D.
    """
    opts: Dict[str, str] = {}
    joined = "\n".join(lines)
    # Find markers A. / B. / C. / D. at start of line or after tab / >=2 spaces
    pattern = re.compile(r"(?:^|\n|\t|\s{2,})([A-D])\.\s+")
    matches = list(pattern.finditer(joined))
    for i, m in enumerate(matches):
        letter = m.group(1)
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(joined)
        opts[letter] = clean_text(joined[start:end])
    return opts


# ---------------------------------------------------------------------------
# Main document parser
# ---------------------------------------------------------------------------

def parse_docx_unit(
    docx_path: str,
    grade: int,
    unit_number: int,
    audio_rel_path: Optional[str] = None,
) -> Dict[str, Any]:
    doc = docx.Document(docx_path)

    # Collect ordered body blocks: ('p', Paragraph) or ('t', Table)
    blocks: List[Tuple[str, Any]] = []
    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            p = Paragraph(child, doc)
            if p.text.strip():
                blocks.append(("p", p))
        elif isinstance(child, CT_Tbl):
            blocks.append(("t", Table(child, doc)))

    # 1. Header metadata from TABLE[0]
    school_info = "SỞ GD&ĐT THANH HÓA • TRƯỜNG THPT HÀM RỒNG • TỔ TIẾNG ANH"
    unit_title = f"Unit {unit_number}"
    academic_year = "2026 – 2027"
    tables = [obj for kind, obj in blocks if kind == "t"]
    if tables:
        t0 = tables[0]
        c0 = clean_text(t0.rows[0].cells[0].text.replace("\n", " • "))
        c1 = t0.rows[0].cells[1].text.strip()
        if c0:
            school_info = c0
        m_title = re.search(r"UNIT\s+\d+\s*:\s*([^\n]+)", c1, re.IGNORECASE)
        if m_title:
            unit_title = clean_text(m_title.group(1))
        m_year = re.search(r"Năm học\s*:\s*([^\n]+)", c1, re.IGNORECASE)
        if m_year:
            academic_year = clean_text(m_year.group(1))

    # Locate top-level PART boundaries in `blocks`
    def find_block_idx(pattern: str, start: int = 0) -> int:
        rx = re.compile(pattern, re.IGNORECASE)
        for i in range(start, len(blocks)):
            if blocks[i][0] == "p" and rx.search(blocks[i][1].text.strip()):
                return i
        return -1

    idx_p1 = find_block_idx(r"^PART\s+I\b")
    idx_p2 = find_block_idx(r"^PART\s+II\b", idx_p1 + 1)
    idx_p3 = find_block_idx(r"^PART\s+III\b", idx_p2 + 1)
    idx_p4 = find_block_idx(r"^PART\s+IV\b", idx_p3 + 1)
    idx_p5 = find_block_idx(r"^PART\s+V\b", idx_p4 + 1)
    idx_p6 = find_block_idx(r"^PART\s+VI\b", idx_p5 + 1)
    idx_ak = find_block_idx(r"^ANSWER\s+KEY", idx_p6 + 1)

    if -1 in (idx_p1, idx_p2, idx_p3, idx_p4, idx_p5, idx_p6, idx_ak):
        raise ValueError(
            f"Missing PART heading in {docx_path}: "
            f"p1={idx_p1}, p2={idx_p2}, p3={idx_p3}, p4={idx_p4}, p5={idx_p5}, p6={idx_p6}, ak={idx_ak}"
        )

    # -----------------------------------------------------------------------
    # PARSE ANSWER KEY, TAPESCRIPTS & SAMPLE WRITING FIRST (so we attach keys)
    # -----------------------------------------------------------------------
    ak_blocks = blocks[idx_ak:]
    ak_paras = [obj.text.strip() for k, obj in ak_blocks if k == "p"]

    vocab_keys: Dict[str, Dict[int, str]] = {}
    grammar_keys: Dict[str, Dict[int, str]] = {}
    listening_keys: Dict[str, Dict[int, str]] = {"section1": {}, "section2": {}, "section3": {}}
    reading_keys: Dict[int, str] = {}
    tapescripts: Dict[str, Dict[str, Any]] = {}
    sample_writing: Dict[str, str] = {"task1": "", "task2": ""}

    ak_mode = ""
    current_ts_sec = ""
    for line in ak_paras:
        if re.match(r"^1\.\s*Answer\s+Key\s*[–-]\s*Part\s+I", line, re.I):
            ak_mode = "vocab"
            continue
        if re.match(r"^2\.\s*Answer\s+Key\s*[–-]\s*Part\s+II", line, re.I):
            ak_mode = "grammar"
            continue
        if re.match(r"^3\.\s*Answer\s+Key\s*[–-]\s*Part\s+III", line, re.I):
            ak_mode = "listen_read"
            continue
        if re.match(r"^4\.\s*Listening\s+Tapescripts?", line, re.I):
            ak_mode = "tapescript"
            continue
        if re.match(r"^5\.\s*Sample\s+Writing", line, re.I):
            ak_mode = "sample_writing"
            continue

        if ak_mode == "vocab":
            m_ex = re.search(r"Ex\s*([A-E])\s*:", line, re.I)
            if m_ex:
                vocab_keys[m_ex.group(1).upper()] = parse_numbered_key_line(line)
        elif ak_mode == "grammar":
            m_ex = re.search(r"Ex\s*([A-D])\s*:", line, re.I)
            if m_ex:
                grammar_keys[m_ex.group(1).upper()] = parse_numbered_key_line(line)
        elif ak_mode == "listen_read":
            if re.search(r"Listening\s+Section\s+1", line, re.I):
                listening_keys["section1"] = parse_numbered_key_line(line)
            elif re.search(r"Listening\s+Section\s+2", line, re.I):
                listening_keys["section2"] = parse_numbered_key_line(line)
            elif re.search(r"Listening\s+Section\s+3", line, re.I):
                listening_keys["section3"] = parse_numbered_key_line(line)
            elif re.search(r"Reading\s+Passage\s+[12]", line, re.I):
                reading_keys.update(parse_numbered_key_line(line))
        elif ak_mode == "tapescript":
            m_sec = re.match(r"^Section\s+(\d+)\s*:\s*(.*)$", line, re.I)
            if m_sec:
                current_ts_sec = f"section{m_sec.group(1)}"
                tapescripts[current_ts_sec] = {
                    "narrator": clean_text(m_sec.group(2)),
                    "dialogue": [],
                }
            elif current_ts_sec:
                # Split speaker turns separated by ' | '
                turns = [clean_text(t) for t in line.split("|") if clean_text(t)]
                for turn in turns:
                    m_sp = re.match(r"^([A-Za-z0-9\s\-']+?)\s*:\s*(.+)$", turn)
                    if m_sp and len(m_sp.group(1)) <= 24:
                        tapescripts[current_ts_sec]["dialogue"].append(
                            {"speaker": m_sp.group(1).strip(), "text": m_sp.group(2).strip()}
                        )
                    else:
                        tapescripts[current_ts_sec]["dialogue"].append(
                            {"speaker": "Speaker", "text": turn}
                        )
        elif ak_mode == "sample_writing":
            if re.search(r"Task\s*1", line, re.I):
                m_body = re.search(r":\s*(.+)$", line)
                sample_writing["task1"] = clean_text(m_body.group(1)) if m_body else clean_text(line)
            elif re.search(r"Task\s*2", line, re.I):
                m_body = re.search(r":\s*(.+)$", line)
                sample_writing["task2"] = clean_text(m_body.group(1)) if m_body else clean_text(line)
            else:
                if sample_writing["task2"]:
                    sample_writing["task2"] += "\n" + clean_text(line)
                elif sample_writing["task1"]:
                    sample_writing["task1"] += "\n" + clean_text(line)

    # -----------------------------------------------------------------------
    # PART I: VOCABULARY
    # -----------------------------------------------------------------------
    p1_blocks = blocks[idx_p1:idx_p2]
    p1_tables = [obj for k, obj in p1_blocks if k == "t"]

    topic_vocab: List[Dict[str, str]] = []
    phrasal_verbs: List[Dict[str, str]] = []
    prepositional_phrases: List[Dict[str, str]] = []
    word_formation: List[Dict[str, Any]] = []

    if len(p1_tables) >= 1:
        for row in p1_tables[0].rows[1:]:
            cells = [c.text.strip() for c in row.cells]
            for col_pair in [(0, 1), (2, 3)]:
                if col_pair[1] < len(cells) and cells[col_pair[0]]:
                    w, pos, ipa = split_word_ipa(cells[col_pair[0]])
                    if w:
                        topic_vocab.append(
                            {
                                "word": w,
                                "pos": pos,
                                "ipa": ipa,
                                "meaning": clean_text(cells[col_pair[1]]),
                            }
                        )

    if len(p1_tables) >= 2:
        for row in p1_tables[1].rows[1:]:
            cells = [c.text.strip() for c in row.cells]
            if len(cells) >= 2 and cells[0]:
                w, pos, ipa = split_word_ipa(cells[0])
                phrasal_verbs.append(
                    {"word": w, "pos": pos or "phr v", "ipa": ipa, "meaning": clean_text(cells[1])}
                )
            if len(cells) >= 4 and cells[2]:
                w, pos, ipa = split_word_ipa(cells[2])
                prepositional_phrases.append(
                    {"word": w, "pos": pos or "phr", "ipa": ipa, "meaning": clean_text(cells[3])}
                )

    if len(p1_tables) >= 3:
        for row in p1_tables[2].rows[1:]:
            cells = [c.text.strip() for c in row.cells]
            if len(cells) >= 3 and cells[0]:
                root_word, root_pos, _ = split_word_ipa(cells[0])
                derivs_raw = [clean_text(x) for x in cells[1].split(";") if clean_text(x)]
                derivs = []
                for dr in derivs_raw:
                    dw, dpos, dipa = split_word_ipa(dr)
                    derivs.append({"word": dw, "pos": dpos, "ipa": dipa, "raw": dr})
                word_formation.append(
                    {
                        "root": root_word,
                        "rootPos": root_pos,
                        "rootRaw": clean_text(cells[0]),
                        "derivatives": derivs,
                        "pattern": clean_text(cells[2]),
                    }
                )

    # Parse Vocabulary Practice Exercises (A–E)
    vocab_exercises = parse_exercises_section(
        p1_blocks, vocab_keys, fallback_prep_bank=[x["word"] for x in prepositional_phrases]
    )

    # -----------------------------------------------------------------------
    # PART II: GRAMMAR
    # -----------------------------------------------------------------------
    p2_blocks = blocks[idx_p2:idx_p3]
    grammar_heading = clean_text(blocks[idx_p2][1].text)
    grammar_topic = ""
    if ":" in grammar_heading:
        grammar_topic = clean_text(grammar_heading.split(":", 1)[1])

    grammar_ref_notes: List[str] = []
    grammar_ref_table: Optional[Dict[str, Any]] = None

    # Find B. Practice Exercises index inside p2_blocks
    idx_g_prac = len(p2_blocks)
    for i, (k, obj) in enumerate(p2_blocks):
        if k == "p" and re.match(r"^B\.\s*Practice\s+Exercises", obj.text.strip(), re.I):
            idx_g_prac = i
            break

    for k, obj in p2_blocks[1:idx_g_prac]:
        if k == "p":
            t = clean_text(obj.text)
            if not re.match(r"^A\.\s*Grammar\s+Reference", t, re.I):
                grammar_ref_notes.append(paragraph_to_rich_html(obj))
                if not grammar_topic and ":" in t:
                    grammar_topic = clean_text(t.split(":", 1)[0])
        elif k == "t":
            headers = [clean_text(c.text) for c in obj.rows[0].cells]
            rows = []
            for r in obj.rows[1:]:
                rows.append([clean_text(c.text) for c in r.cells])
            grammar_ref_table = {"headers": headers, "rows": rows}

    grammar_exercises = parse_exercises_section(p2_blocks[idx_g_prac:], grammar_keys)

    # -----------------------------------------------------------------------
    # PART III: LISTENING
    # -----------------------------------------------------------------------
    p3_paras = [obj for k, obj in blocks[idx_p3:idx_p4] if k == "p"]
    instructions: List[str] = []
    sec1_idx = sec2_idx = sec3_idx = -1
    for i, p in enumerate(p3_paras):
        t = clean_text(p.text)
        if re.match(r"^Section\s+1\b", t, re.I):
            sec1_idx = i
        elif re.match(r"^Section\s+2\b", t, re.I):
            sec2_idx = i
        elif re.match(r"^Section\s+3\b", t, re.I):
            sec3_idx = i
        elif sec1_idx == -1 and t.startswith("•"):
            instructions.append(clean_text(t.lstrip("•").strip()))

    # Section 1 (Notes completion Q1–5)
    s1_paras = p3_paras[sec1_idx:sec2_idx]
    s1_title = clean_text(s1_paras[0].text)
    s1_prompt = ""
    s1_items: List[Dict[str, Any]] = []
    q_counter = 1
    for p in s1_paras[1:]:
        t = clean_text(p.text)
        # Check if prompt line vs note item
        if (not re.search(r"_{3,}", t)) and (not t.startswith("•")) and (not re.match(r"^\d+\.", t)):
            s1_prompt = (s1_prompt + " " + t).strip()
        else:
            has_blank = bool(re.search(r"_{3,}", t))
            qnum: Optional[int] = None
            m_paren = re.search(r"\((\d+)\)\s*_{3,}", t)
            m_lead = re.match(r"^(\d+)\.\s+", t)
            if m_paren:
                qnum = int(m_paren.group(1))
            elif m_lead and has_blank:
                qnum = int(m_lead.group(1))
            elif has_blank:
                qnum = q_counter
                q_counter += 1
            s1_items.append(
                {
                    "text": t.lstrip("•").strip(),
                    "questionNumber": qnum,
                    "answer": listening_keys["section1"].get(qnum, "") if qnum else "",
                }
            )
    if not s1_prompt and ":" in s1_title:
        s1_prompt = clean_text(s1_title.split(":", 1)[1])

    # Section 2 (MCQ Q6–10)
    s2_paras = p3_paras[sec2_idx:sec3_idx]
    s2_title = clean_text(s2_paras[0].text)
    s2_prompt = ""
    s2_questions: List[Dict[str, Any]] = []
    i = 1
    while i < len(s2_paras):
        t = clean_text(s2_paras[i].text)
        m_q = re.match(r"^(?:Question\s+)?(\d+)[\.:]\s*(.+)$", t, re.I)
        if m_q:
            qnum = int(m_q.group(1))
            qtext = m_q.group(2).strip()
            opt_lines: List[str] = []
            j = i + 1
            while j < len(s2_paras):
                nt = clean_text(s2_paras[j].text)
                if re.match(r"^(?:Question\s+)?\d+[\.:]\s+", nt, re.I):
                    break
                opt_lines.append(s2_paras[j].text.strip())
                j += 1
            opts = parse_inline_options(opt_lines)
            s2_questions.append(
                {
                    "number": qnum,
                    "question": qtext,
                    "options": opts,
                    "answer": listening_keys["section2"].get(qnum, ""),
                }
            )
            i = j
        else:
            s2_prompt = (s2_prompt + " " + t).strip()
            i += 1
    if not s2_prompt and ":" in s2_title:
        s2_prompt = clean_text(s2_title.split(":", 1)[1])

    # Section 3 (Summary completion Q11–15)
    s3_paras = p3_paras[sec3_idx:]
    s3_title = clean_text(s3_paras[0].text)
    s3_prompt = ""
    s3_summary = ""
    for p in s3_paras[1:]:
        t = clean_text(p.text)
        if re.search(r"\(\d+\)\s*_{3,}", t):
            s3_summary = (s3_summary + " " + t).strip()
        else:
            s3_prompt = (s3_prompt + " " + t).strip()
    if not s3_prompt and ":" in s3_title:
        s3_prompt = clean_text(s3_title.split(":", 1)[1])

    # -----------------------------------------------------------------------
    # PART IV: READING COMPREHENSION (2 Passages, 18 Questions)
    # -----------------------------------------------------------------------
    p4_paras = [obj for k, obj in blocks[idx_p4 + 1 : idx_p5] if k == "p"]
    reading_passages = parse_reading_section(p4_paras, reading_keys)

    # -----------------------------------------------------------------------
    # PART V: WRITING (Task 1 & Task 2)
    # -----------------------------------------------------------------------
    p5_paras = [clean_text(obj.text) for k, obj in blocks[idx_p5 + 1 : idx_p6] if k == "p"]
    writing_tasks: List[Dict[str, Any]] = []
    curr_task: Optional[Dict[str, Any]] = None
    for line in p5_paras:
        m_t = re.match(r"^Task\s+(\d+)\s*\(([^)]+)\)\s*:\s*(.*)$", line, re.I)
        if m_t:
            if curr_task:
                writing_tasks.append(curr_task)
            tnum = int(m_t.group(1))
            meta = clean_text(m_t.group(2))
            body = clean_text(m_t.group(3))
            prompt_text = body
            outline_text = ""
            m_out = re.search(r"(Suggested\s+outline|Required\s+structure)\s*:\s*(.+)$", body, re.I)
            if m_out:
                prompt_text = clean_text(body[: m_out.start()])
                outline_text = clean_text(m_out.group(0))
            curr_task = {
                "id": f"task{tnum}",
                "number": tnum,
                "meta": meta,
                "prompt": prompt_text,
                "outline": outline_text,
                "sample": sample_writing.get(f"task{tnum}", ""),
            }
        elif curr_task:
            if curr_task["outline"]:
                curr_task["outline"] += " " + line
            else:
                curr_task["outline"] = line
    if curr_task:
        writing_tasks.append(curr_task)

    # -----------------------------------------------------------------------
    # PART VI: SPEAKING (5 Topics)
    # -----------------------------------------------------------------------
    p6_paras = [clean_text(obj.text) for k, obj in blocks[idx_p6 + 1 : idx_ak] if k == "p"]
    speaking_topics: List[Dict[str, Any]] = []
    curr_sp: Optional[Dict[str, Any]] = None
    for line in p6_paras:
        m_top = re.match(r"^Topic\s+(\d+)\s*:\s*(.+)$", line, re.I)
        if m_top:
            if curr_sp:
                speaking_topics.append(curr_sp)
            curr_sp = {
                "number": int(m_top.group(1)),
                "title": clean_text(m_top.group(2)),
                "ideas": [],
            }
        elif curr_sp:
            idea_clean = clean_text(line.lstrip("•-–").strip())
            if idea_clean:
                curr_sp["ideas"].append(idea_clean)
    if curr_sp:
        speaking_topics.append(curr_sp)

    # Assemble clean unit schema
    return {
        "id": f"g{grade}-u{unit_number:02d}",
        "grade": grade,
        "unitNumber": unit_number,
        "title": unit_title,
        "schoolInfo": school_info,
        "academicYear": academic_year,
        "grammarTopic": grammar_topic,
        "audioFile": audio_rel_path or "",
        "vocabulary": {
            "topicVocabulary": topic_vocab,
            "phrasalVerbs": phrasal_verbs,
            "prepositionalPhrases": prepositional_phrases,
            "wordFormation": word_formation,
            "exercises": vocab_exercises,
        },
        "grammar": {
            "topic": grammar_topic,
            "referenceNotes": grammar_ref_notes,
            "referenceTable": grammar_ref_table,
            "exercises": grammar_exercises,
        },
        "listening": {
            "audioFile": audio_rel_path or "",
            "instructions": instructions,
            "section1": {
                "title": "Section 1 • Questions 1–5",
                "prompt": s1_prompt,
                "items": s1_items,
            },
            "section2": {
                "title": "Section 2 • Questions 6–10",
                "prompt": s2_prompt,
                "questions": s2_questions,
            },
            "section3": {
                "title": "Section 3 • Questions 11–15",
                "prompt": s3_prompt,
                "summary": s3_summary,
                "answers": {str(k): v for k, v in sorted(listening_keys["section3"].items())},
            },
            "tapescripts": tapescripts,
        },
        "reading": {
            "passages": reading_passages,
        },
        "writing": {
            "tasks": writing_tasks,
        },
        "speaking": {
            "topics": speaking_topics,
        },
    }


def parse_exercises_section(
    sec_blocks: List[Tuple[str, Any]],
    answer_keys: Dict[str, Dict[int, str]],
    fallback_prep_bank: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    """Parse Exercise A..E (Vocabulary or Grammar) preserving rich HTML & exercise types."""
    paras = [obj for k, obj in sec_blocks if k == "p"]
    ex_indices: List[Tuple[int, str, str]] = []
    for i, p in enumerate(paras):
        t = clean_text(p.text)
        m = re.match(r"^Exercise\s+([A-E])[\.:]\s*(.+)$", t, re.I)
        if m:
            ex_indices.append((i, m.group(1).upper(), clean_text(m.group(2))))

    exercises: List[Dict[str, Any]] = []
    for idx_pos, (start_i, letter, title) in enumerate(ex_indices):
        end_i = ex_indices[idx_pos + 1][0] if idx_pos + 1 < len(ex_indices) else len(paras)
        chunk = paras[start_i + 1 : end_i]
        keys = answer_keys.get(letter, {})

        # Detect word bank in title (after ':')
        word_bank: List[str] = []
        if ":" in title and any(k in title.lower() for k in ("words in the box", "phrasal verbs", "prepositional phrases")):
            bank_str = title.split(":", 1)[1]
            word_bank = [clean_text(w) for w in bank_str.split(",") if clean_text(w)]
        elif fallback_prep_bank and "prepositional phrase from section" in title.lower():
            word_bank = list(fallback_prep_bank)

        # Detect exercise type
        raw_texts = [clean_text(p.text) for p in chunk]
        is_mcq_abcd = any(re.match(r"^Question\s+\d+\s*:", t, re.I) for t in raw_texts)
        is_inline_choice = (not is_mcq_abcd) and any(
            re.search(r"\([^()/]+/[^()/]+\)", t) for t in raw_texts
        )
        is_mistake = "mistake" in title.lower()
        is_rewrite = "rewrite" in title.lower() or "combine" in title.lower()

        items: List[Dict[str, Any]] = []

        if is_mcq_abcd:
            ex_type = "mcq"
            i = 0
            while i < len(chunk):
                t = clean_text(chunk[i].text)
                m_q = re.match(r"^Question\s+(\d+)\s*:\s*(.+)$", t, re.I)
                if m_q:
                    qnum = int(m_q.group(1))
                    qhtml = paragraph_to_rich_html(chunk[i])
                    qhtml = re.sub(r"^(?:<strong>\s*)?Question\s+\d+\s*:\s*(?:</strong>\s*)?", "", qhtml, flags=re.I)
                    opt_lines = []
                    j = i + 1
                    while j < len(chunk) and not re.match(r"^Question\s+\d+\s*:", clean_text(chunk[j].text), re.I):
                        opt_lines.append(chunk[j].text.strip())
                        j += 1
                    opts = parse_inline_options(opt_lines)
                    items.append(
                        {
                            "number": qnum,
                            "promptHtml": qhtml,
                            "options": opts,
                            "answer": keys.get(qnum, ""),
                        }
                    )
                    i = j
                else:
                    i += 1
        elif is_inline_choice:
            ex_type = "inline-choice"
            for p in chunk:
                t = clean_text(p.text)
                m = re.match(r"^(\d+)\.\s*(.+)$", t)
                if not m:
                    continue
                qnum = int(m.group(1))
                body = m.group(2)
                m_ch = re.search(r"\(([^()]+/[^()]+)\)", body)
                choices = [clean_text(c) for c in m_ch.group(1).split("/")] if m_ch else []
                items.append(
                    {
                        "number": qnum,
                        "promptHtml": re.sub(r"^\d+\.\s*", "", paragraph_to_rich_html(p)),
                        "choices": choices,
                        "answer": keys.get(qnum, ""),
                    }
                )
        elif is_mistake:
            ex_type = "mistake"
            for p in chunk:
                t = clean_text(p.text)
                m = re.match(r"^(\d+)\.\s*(.+)$", t)
                if not m:
                    continue
                qnum = int(m.group(1))
                qhtml = re.sub(r"^\d+\.\s*", "", paragraph_to_rich_html(p))
                # Strip trailing '-> _____'
                qhtml = re.sub(r"\s*(?:->|→)\s*_{3,}\s*$", "", qhtml)
                items.append(
                    {
                        "number": qnum,
                        "promptHtml": qhtml.strip(),
                        "answer": keys.get(qnum, ""),
                    }
                )
        elif is_rewrite:
            ex_type = "rewrite"
            for p in chunk:
                raw_lines = [clean_text(x) for x in p.text.split("\n") if clean_text(x)]
                if not raw_lines:
                    continue
                m = re.match(r"^(\d+)\.\s*(.+)$", raw_lines[0])
                if not m:
                    continue
                qnum = int(m.group(1))
                full_html = paragraph_to_rich_html(p)
                # Split on newline if starter arrow exists inside same paragraph
                parts = [x.strip() for x in full_html.split("\n") if x.strip()]
                prompt_html = re.sub(r"^\d+\.\s*", "", parts[0])
                starter = ""
                if len(parts) > 1:
                    s_raw = html.unescape(clean_text(re.sub(r"<[^>]+>", "", parts[1])))
                    s_raw = re.sub(r"^(?:->|→)\s*", "", s_raw)
                    s_raw = re.sub(r"_{3,}\.?$", "", s_raw).strip()
                    starter = s_raw
                items.append(
                    {
                        "number": qnum,
                        "promptHtml": prompt_html,
                        "starter": starter,
                        "answer": keys.get(qnum, ""),
                    }
                )
        else:
            ex_type = "fill"
            for p in chunk:
                t = clean_text(p.text)
                m = re.match(r"^(\d+)\.\s*(.+)$", t)
                if not m:
                    continue
                qnum = int(m.group(1))
                qhtml = re.sub(r"^\d+\.\s*", "", paragraph_to_rich_html(p))
                # Extract bracket hint like (PARTICIPATE) or (learn)
                cue = ""
                m_cue = re.search(r"\(([A-Z\-]+)\)\s*$", t)
                if m_cue:
                    cue = m_cue.group(1)
                items.append(
                    {
                        "number": qnum,
                        "promptHtml": qhtml,
                        "cue": cue,
                        "answer": keys.get(qnum, ""),
                    }
                )

        exercises.append(
            {
                "id": f"ex-{letter.lower()}",
                "letter": letter,
                "title": title,
                "type": ex_type,
                "wordBank": word_bank,
                "items": items,
            }
        )

    return exercises


def parse_reading_section(
    p4_paras: List[Paragraph], reading_keys: Dict[int, str]
) -> List[Dict[str, Any]]:
    """Split Part IV into 2 passages (Q1–8 and Q9–18), preserving underlines & [I]-[IV]."""
    starts: List[int] = []
    for i, p in enumerate(p4_paras):
        if re.match(r"^Read\s+the\s+following\s+passage", clean_text(p.text), re.I):
            starts.append(i)

    passages: List[Dict[str, Any]] = []
    for idx, st in enumerate(starts):
        en = starts[idx + 1] if idx + 1 < len(starts) else len(p4_paras)
        sub = p4_paras[st:en]
        instruction = clean_text(sub[0].text)

        # Find first Question N:
        first_q = len(sub)
        for i in range(1, len(sub)):
            if re.match(r"^Question\s+\d+\s*:", clean_text(sub[i].text.replace("\n", " ")), re.I):
                first_q = i
                break

        title = clean_text(sub[1].text) if first_q > 1 else f"Passage {idx + 1}"
        body_paras_raw = sub[2:first_q]
        source = ""
        paragraphs_html: List[str] = []
        for bp in body_paras_raw:
            t = clean_text(bp.text)
            if t.startswith("(Adapted") or t.startswith("Adapted from") or t.startswith("(Source"):
                source = t
            else:
                paragraphs_html.append(paragraph_to_rich_html(bp))

        # Parse questions
        questions: List[Dict[str, Any]] = []
        i = first_q
        while i < len(sub):
            t = clean_text(sub[i].text.replace("\n", " "))
            m_q = re.match(r"^Question\s+(\d+)\s*:\s*(.+)$", t, re.I | re.S)
            if m_q:
                qnum = int(m_q.group(1))
                qhtml = re.sub(
                    r"^(?:<strong>\s*)?Question\s+\d+\s*:\s*(?:</strong>\s*)?",
                    "",
                    paragraph_to_rich_html(sub[i]),
                    flags=re.I,
                ).replace("\n", "<br/>")
                opt_lines = []
                j = i + 1
                while j < len(sub) and not re.match(r"^Question\s+\d+\s*:", clean_text(sub[j].text.replace("\n", " ")), re.I):
                    line_txt = sub[j].text.strip()
                    # Handle extra quote line belonging to Question 9 before options A. B. C. D.
                    if not opt_lines and not re.match(r"^[A-D]\.\s+", line_txt):
                        qhtml += "<br/>" + paragraph_to_rich_html(sub[j])
                    else:
                        opt_lines.append(line_txt)
                    j += 1
                opts = parse_inline_options(opt_lines)
                questions.append(
                    {
                        "number": qnum,
                        "questionHtml": qhtml,
                        "options": opts,
                        "answer": reading_keys.get(qnum, ""),
                    }
                )
                i = j
            else:
                i += 1

        passages.append(
            {
                "number": idx + 1,
                "instruction": instruction,
                "title": title,
                "paragraphsHtml": paragraphs_html,
                "source": source,
                "questions": questions,
            }
        )

    return passages


# ---------------------------------------------------------------------------
# Registry updater (`data/grades.json`)
# ---------------------------------------------------------------------------

def update_grades_registry(project_root: Path, unit_data: Dict[str, Any], json_rel: str) -> None:
    reg_path = project_root / "data" / "grades.json"
    if reg_path.exists():
        registry = json.loads(reg_path.read_text(encoding="utf-8"))
    else:
        registry = {
            "school": "Trường THPT Hàm Rồng",
            "department": "Sở GD&ĐT Thanh Hóa • Tổ Tiếng Anh",
            "curriculum": "Global Success (Kết nối tri thức với cuộc sống)",
            "academicYear": "2026 – 2027",
            "grades": [
                {
                    "grade": 10,
                    "label": "Tiếng Anh 10",
                    "subtitle": "Global Success 10 • Nền tảng 6 kỹ năng THPT",
                    "status": "coming-soon",
                    "units": [],
                },
                {
                    "grade": 11,
                    "label": "Tiếng Anh 11",
                    "subtitle": "Global Success 11 • Chuyên đề bổ trợ 6 kỹ năng & Audio chuẩn",
                    "status": "active",
                    "units": [],
                },
                {
                    "grade": 12,
                    "label": "Tiếng Anh 12",
                    "subtitle": "Global Success 12 • Luyện thi Tốt nghiệp THPT & IELTS cơ bản",
                    "status": "coming-soon",
                    "units": [],
                },
            ],
        }

    grade_num = unit_data["grade"]
    target_grade = None
    for g in registry["grades"]:
        if g["grade"] == grade_num:
            target_grade = g
            break
    if target_grade is None:
        target_grade = {
            "grade": grade_num,
            "label": f"Tiếng Anh {grade_num}",
            "subtitle": f"Global Success {grade_num}",
            "status": "active",
            "units": [],
        }
        registry["grades"].append(target_grade)

    vocab_count = (
        len(unit_data["vocabulary"]["topicVocabulary"])
        + len(unit_data["vocabulary"]["phrasalVerbs"])
        + len(unit_data["vocabulary"]["prepositionalPhrases"])
    )
    reading_q_count = sum(len(p["questions"]) for p in unit_data["reading"]["passages"])

    summary_entry = {
        "id": unit_data["id"],
        "unitNumber": unit_data["unitNumber"],
        "title": unit_data["title"],
        "grammarTopic": unit_data["grammarTopic"],
        "dataFile": json_rel.replace("\\", "/"),
        "audioFile": unit_data.get("audioFile", "").replace("\\", "/"),
        "stats": {
            "vocabWords": vocab_count,
            "listeningQuestions": 15,
            "readingQuestions": reading_q_count,
            "writingTasks": len(unit_data["writing"]["tasks"]),
            "speakingTopics": len(unit_data["speaking"]["topics"]),
        },
        "status": "ready",
    }

    # Upsert by unitNumber
    existing_idx = next(
        (i for i, u in enumerate(target_grade["units"]) if u["unitNumber"] == unit_data["unitNumber"]),
        None,
    )
    if existing_idx is not None:
        target_grade["units"][existing_idx] = summary_entry
    else:
        target_grade["units"].append(summary_entry)
    target_grade["units"].sort(key=lambda x: x["unitNumber"])
    target_grade["status"] = "active"

    reg_path.parent.mkdir(parents=True, exist_ok=True)
    reg_path.write_text(json.dumps(registry, ensure_ascii=False, indent=2), encoding="utf-8")


# ---------------------------------------------------------------------------
# CLI & Batch runner for Grade 11 Units 4..10
# ---------------------------------------------------------------------------

def batch_grade11(project_root: Path) -> None:
    doc_dir = Path(
        r"C:\Users\ADMIN\.gemini\antigravity\brain\1f0b893d-c45e-4d94-ac52-724487fc10f7\browser_sandbox\downloads"
    )
    mp3_dir = Path(r"c:\Users\ADMIN\Downloads\Phòng thi nói tự động\Listening_MP3_Lop11_Unit4_10")

    manifest = [
        (4, "Unit_4_ASEAN_and_Viet_Nam_Global_Success_11.docx", "Unit_4_ASEAN_and_Viet_Nam_Listening_Complete.mp3"),
        (5, "Unit_5_Global_Warming_Global_Success_11.docx", "Unit_5_Global_Warming_Listening_Complete.mp3"),
        (6, "Unit_6_Preserving_Our_Heritage_Global_Success_11.docx", "Unit_6_Preserving_Our_Heritage_Listening_Complete.mp3"),
        (7, "Unit_7_Education_Options_for_School_Leavers_Global_Success_11.docx", "Unit_7_Education_Options_for_School_Leavers_Listening_Complete.mp3"),
        (8, "Unit_8_Becoming_Independent_Global_Success_11_v2.docx", "Unit_8_Becoming_Independent_Listening_Complete.mp3"),
        (9, "Unit_9_Social_Issues_Global_Success_11_v2.docx", "Unit_9_Social_Issues_Listening_Complete.mp3"),
        (10, "Unit_10_The_Ecosystem_Global_Success_11_v2.docx", "Unit_10_The_Ecosystem_Listening_Complete.mp3"),
    ]

    # Ensure grade10, grade11, grade12 directories exist
    for g in (10, 11, 12):
        (project_root / "data" / f"grade{g}").mkdir(parents=True, exist_ok=True)
        (project_root / "audio" / f"grade{g}").mkdir(parents=True, exist_ok=True)

    # Reset grades.json for clean build
    reg_path = project_root / "data" / "grades.json"
    if reg_path.exists():
        reg_path.unlink()

    all_ok = True
    for unit_num, docx_fn, mp3_fn in manifest:
        docx_path = doc_dir / docx_fn
        mp3_src = mp3_dir / mp3_fn
        audio_rel = f"audio/grade11/{mp3_fn}"
        mp3_dst = project_root / audio_rel

        if not docx_path.exists():
            print(f"[ERROR] Missing docx: {docx_path}")
            all_ok = False
            continue
        if mp3_src.exists():
            if (not mp3_dst.exists()) or mp3_dst.stat().st_size != mp3_src.stat().st_size:
                shutil.copy2(mp3_src, mp3_dst)
        else:
            print(f"[WARN] Missing mp3: {mp3_src}")

        data = parse_docx_unit(str(docx_path), grade=11, unit_number=unit_num, audio_rel_path=audio_rel)
        json_rel = f"data/grade11/unit{unit_num:02d}.json"
        out_json = project_root / json_rel
        out_json.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        update_grades_registry(project_root, data, json_rel)

        # Validation audit
        tv = len(data["vocabulary"]["topicVocabulary"])
        pv = len(data["vocabulary"]["phrasalVerbs"])
        pp = len(data["vocabulary"]["prepositionalPhrases"])
        wf = len(data["vocabulary"]["wordFormation"])
        vex = [f"{e['letter']}({e['type']}:{len(e['items'])},k={sum(1 for it in e['items'] if it['answer'])})" for e in data["vocabulary"]["exercises"]]
        gex = [f"{e['letter']}({e['type']}:{len(e['items'])},k={sum(1 for it in e['items'] if it['answer'])})" for e in data["grammar"]["exercises"]]
        l1 = sum(1 for x in data["listening"]["section1"]["items"] if x["questionNumber"] and x["answer"])
        l2 = sum(1 for x in data["listening"]["section2"]["questions"] if x["answer"] and len(x["options"]) == 3)
        l3 = len(data["listening"]["section3"]["answers"])
        ts = len(data["listening"]["tapescripts"])
        rq = sum(len(p["questions"]) for p in data["reading"]["passages"])
        rk = sum(1 for p in data["reading"]["passages"] for q in p["questions"] if q["answer"] and len(q["options"]) == 4)
        wt = sum(1 for t in data["writing"]["tasks"] if t["sample"])
        sp = len(data["speaking"]["topics"])

        print(
            f"[OK] Unit {unit_num:02d}: {data['title']}\n"
            f"     Vocab: topic={tv}, phrV={pv}, prepP={pp}, wf={wf} | Ex: {', '.join(vex)}\n"
            f"     Grammar ({data['grammarTopic']}): Ex: {', '.join(gex)}\n"
            f"     Listening: S1={l1}/5, S2={l2}/5, S3={l3}/5, tapescripts={ts}/3 | MP3={mp3_dst.exists()} ({mp3_dst.stat().st_size//1024 if mp3_dst.exists() else 0} KB)\n"
            f"     Reading: {len(data['reading']['passages'])} passages, Q={rq} (4-opt+key={rk}) | Writing: {wt}/2 samples | Speaking: {sp}/5 topics"
        )

    if not all_ok:
        sys.exit(1)


def main() -> None:
    parser = argparse.ArgumentParser(description="Import Global Success .docx units into Ham Rong English Hub")
    parser.add_argument("--batch-grade11", action="store_true", help="Import Grade 11 Units 4..10 and copy MP3 files")
    parser.add_argument("--docx", type=str, help="Path to a single .docx file")
    parser.add_argument("--grade", type=int, help="Grade number (10, 11, or 12)")
    parser.add_argument("--unit", type=int, help="Unit number (1..10)")
    parser.add_argument("--audio", type=str, default="", help="Relative path to MP3 inside project (e.g. audio/grade10/Unit_1.mp3)")
    args = parser.parse_args()

    project_root = Path(__file__).resolve().parent.parent

    if args.batch_grade11:
        batch_grade11(project_root)
        return

    if not (args.docx and args.grade and args.unit):
        parser.error("Provide either --batch-grade11 OR (--docx, --grade, --unit)")

    data = parse_docx_unit(args.docx, grade=args.grade, unit_number=args.unit, audio_rel_path=args.audio)
    json_rel = f"data/grade{args.grade}/unit{args.unit:02d}.json"
    out_json = project_root / json_rel
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    update_grades_registry(project_root, data, json_rel)
    print(f"[OK] Imported Grade {args.grade} Unit {args.unit} -> {out_json}")


if __name__ == "__main__":
    main()
