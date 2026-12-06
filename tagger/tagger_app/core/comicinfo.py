# ARCHITECTURAL_EXEMPTION: Exhaustive ComicInfo XML v2.1 schema serialization
"""ComicInfo.xml read/generate/write for CBZ archives and adjacent sidecars.

Extracted from the legacy tagger.py monolith (architecture review, step 1).
"""
import os
import re
import tempfile
import zipfile
import xml.etree.ElementTree as ET
from xml.dom import minidom

from tagger_app.core.metadata import (
    normalize_metadata,
    clean_format_and_edition,
    normalize_publisher,
    clean_description,
    is_title_same_as_series,
    resolve_creator_roles,
)


MAX_XML_BYTES = 2 * 1024 * 1024
_UNSAFE_XML_RE = re.compile(rb"<!(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)


def parse_safe_xml(xml_data):
    """Parse ComicInfo XML after enforcing 2MB size limit and blocking DTD/ENTITY."""
    raw = xml_data.encode("utf-8") if isinstance(xml_data, str) else xml_data
    if len(raw) > MAX_XML_BYTES:
        raise ValueError("ComicInfo.xml exceeds 2MB limit")
    if _UNSAFE_XML_RE.search(raw):
        raise ValueError("Unsafe DOCTYPE/ENTITY declaration in ComicInfo.xml")
    return ET.fromstring(raw)


def _read_comic_info_source(file_path):
    """Return raw ComicInfo.xml text/bytes from an adjacent sidecar or ZIP."""
    if not os.path.exists(file_path):
        return None

    sidecar = sidecar_path_for(file_path)
    if os.path.exists(sidecar):
        try:
            if os.path.getsize(sidecar) > MAX_XML_BYTES:
                print("[-] ComicInfo.xml sidecar exceeds 2MB limit")
                return None
            with open(sidecar, "r", encoding="utf-8") as handle:
                return handle.read()
        except Exception as e:
            print(f"[-] Failed to read ComicInfo.xml sidecar: {e}")

    if not zipfile.is_zipfile(file_path):
        return None

    try:
        with zipfile.ZipFile(file_path, 'r') as archive:
            if "ComicInfo.xml" in archive.namelist():
                if archive.getinfo("ComicInfo.xml").file_size > MAX_XML_BYTES:
                    print("[-] ComicInfo.xml archive entry exceeds 2MB limit")
                    return None
                return archive.read("ComicInfo.xml")
    except Exception as e:
        print(f"[-] Failed to read existing ComicInfo.xml: {e}")

    return None


def read_comic_info_xml(cbz_path):
    """
    Reads existing ComicInfo.xml metadata, preferring the adjacent sidecar
    and falling back to the CBZ archive contents.
    """
    xml_data = _read_comic_info_source(cbz_path)
    if xml_data is None:
        return None

    try:
        root = parse_safe_xml(xml_data)
        metadata = {}

        tag_mappings = {
            "Title": "title",
            "Series": "series",
            "Number": "number",
            "Publisher": "publisher",
            "Imprint": "imprint",
            "Summary": "description",
            "Year": "year",
            "Month": "month",
            "Day": "day",
            "PageCount": "pages",
            "LanguageISO": "language",
            "Genre": "genres",
            "Tags": "tags",
            "GTIN": "isbn",
            "Writer": "writer",
            "Penciller": "penciller",
            "Inker": "inker",
            "Colorist": "colorist",
            "Letterer": "letterer",
            "CoverArtist": "cover_artist",
            "Editor": "editor",
            "Volume": "volume",
            "Characters": "characters",
            "Teams": "teams",
            "Locations": "locations",
            "StoryArc": "story_arc",
            "StoryArcNumber": "story_arc_number",
            "StoryArcs": "story_arcs",
            "Web": "web",
            "AgeRating": "age_rating"
        }

        for xml_tag, meta_key in tag_mappings.items():
            elem = root.find(xml_tag)
            if elem is not None and elem.text:
                val = elem.text.strip()
                if meta_key == "genres":
                    metadata[meta_key] = [g.strip() for g in val.split(",") if g.strip()]
                elif meta_key == "writer":
                    metadata["authors"] = [a.strip() for a in val.split(",") if a.strip()]
                else:
                    metadata[meta_key] = val

        return normalize_metadata(metadata)
    except Exception as e:
        print(f"[-] Failed to parse existing ComicInfo.xml: {e}")
        return None


def generate_comic_info_xml(metadata, enabled_fields=None):
    """
    Creates a ComicInfo.xml compliant string from our metadata dict.
    """
    if not metadata or not isinstance(metadata, dict):
        metadata = {}
    else:
        metadata = resolve_creator_roles(dict(metadata))

    def _clean_str(val):
        if val is None:
            return ""
        if isinstance(val, (list, tuple, set)):
            items = [str(x).strip() for x in val if x is not None and str(x).strip()]
            return ", ".join(items)
        return str(val).strip()

    root = ET.Element("ComicInfo", {
        "xmlns:xsi": "http://www.w3.org/2001/XMLSchema-instance",
        "xmlns:xsd": "http://www.w3.org/2001/XMLSchema"
    })
    
    # Title & Series & Issue Number
    title_val = clean_format_and_edition(_clean_str(metadata.get("title") or metadata.get("Title") or metadata.get("issue_title") or metadata.get("IssueTitle")))
    series_val = clean_format_and_edition(_clean_str(metadata.get("series") or metadata.get("Series")))
    
    # Rule: If the title and series match (including issue numbers, #3, 3, volume suffixes, or format tags), do NOT add Title; keep Series
    if title_val and (is_title_same_as_series(title_val, series_val) or (not series_val and is_title_same_as_series(title_val, ""))):
        title_val = ""

    if series_val:
        ET.SubElement(root, "Series").text = series_val
    if title_val:
        ET.SubElement(root, "Title").text = title_val
        
    num_val = _clean_str(metadata.get("number") or metadata.get("Number") or metadata.get("issue_number") or metadata.get("issue") or metadata.get("Issue"))
    vol_val = _clean_str(metadata.get("volume") or metadata.get("Volume"))
    if not num_val and vol_val:
        num_val = vol_val
    if num_val:
        ET.SubElement(root, "Number").text = num_val
    if vol_val:
        ET.SubElement(root, "Volume").text = vol_val
        
    pub_val = normalize_publisher(_clean_str(metadata.get("publisher") or metadata.get("Publisher")))
    if pub_val:
        ET.SubElement(root, "Publisher").text = pub_val
        
    desc_val = clean_description(_clean_str(metadata.get("description") or metadata.get("Description") or metadata.get("summary") or metadata.get("Summary")))
    if desc_val:
        ET.SubElement(root, "Summary").text = desc_val
        
    # Handle Year / Month / Day
    year = _clean_str(metadata.get("year") or metadata.get("Year"))
    month = _clean_str(metadata.get("month") or metadata.get("Month"))
    day = _clean_str(metadata.get("day") or metadata.get("Day"))
    
    p_date = _clean_str(metadata.get("publish_date") or metadata.get("PublishDate") or metadata.get("cover_date") or metadata.get("CoverDate"))
    if not year and p_date:
        if "-" in p_date:
            year_parts = p_date.split("-")
            if len(year_parts) > 0 and len(year_parts[0]) == 4:
                year = year_parts[0]
            if len(year_parts) > 1:
                try:
                    month = str(int(year_parts[1]))
                except ValueError:
                    pass  # Non-numeric month; fallback to month name matching below
            if len(year_parts) > 2:
                try:
                    day = str(int(year_parts[2]))
                except ValueError:
                    pass  # Non-numeric day fallback
        
        if not year:
            match = re.search(r'\b(19|20)\d{2}\b', p_date)
            if match:
                year = match.group(0)
        
        if not month:
            months = ["january", "february", "march", "april", "may", "june", 
                      "july", "august", "september", "october", "november", "december"]
            for i, m in enumerate(months):
                if m in p_date.lower():
                    month = str(i + 1)
                    break
    
    if year:
        ET.SubElement(root, "Year").text = str(year)
    if month:
        ET.SubElement(root, "Month").text = str(month)
    if day:
        ET.SubElement(root, "Day").text = str(day)
            
    # Optional tags driven by enabled_fields.
    
    # 1. Writer / Authors
    if enabled_fields is None or "Writer" in enabled_fields:
        writer_val = _clean_str(metadata.get("writer") or metadata.get("Writer") or metadata.get("authors") or metadata.get("Authors"))
        if writer_val:
            ET.SubElement(root, "Writer").text = writer_val
            
    # 2. Penciller
    if enabled_fields is None or "Penciller" in enabled_fields:
        penciller_val = _clean_str(metadata.get("penciller") or metadata.get("Penciller"))
        if penciller_val:
            ET.SubElement(root, "Penciller").text = penciller_val
            
    # 3. Inker
    if enabled_fields is None or "Inker" in enabled_fields:
        inker_val = _clean_str(metadata.get("inker") or metadata.get("Inker"))
        if inker_val:
            ET.SubElement(root, "Inker").text = inker_val
            
    # 4. Colorist
    if enabled_fields is None or "Colorist" in enabled_fields:
        colorist_val = _clean_str(metadata.get("colorist") or metadata.get("Colorist"))
        if colorist_val:
            ET.SubElement(root, "Colorist").text = colorist_val
            
    # 5. Letterer
    if enabled_fields is None or "Letterer" in enabled_fields:
        letterer_val = _clean_str(metadata.get("letterer") or metadata.get("Letterer"))
        if letterer_val:
            ET.SubElement(root, "Letterer").text = letterer_val
            
    # 6. CoverArtist
    if enabled_fields is None or "CoverArtist" in enabled_fields:
        cover_val = _clean_str(metadata.get("cover_artist") or metadata.get("CoverArtist") or metadata.get("coverArtist"))
        if cover_val:
            ET.SubElement(root, "CoverArtist").text = cover_val
            
    # 7. Editor
    if enabled_fields is None or "Editor" in enabled_fields:
        editor_val = _clean_str(metadata.get("editor") or metadata.get("Editor"))
        if editor_val:
            ET.SubElement(root, "Editor").text = editor_val
            
    # 8. Genre
    if enabled_fields is None or "Genre" in enabled_fields:
        raw_genre = metadata.get("genres") or metadata.get("Genre") or metadata.get("genre")
        if isinstance(raw_genre, list):
            clean_genres = [g.strip() for g in raw_genre if g and g.strip().lower() not in ['comic', 'comics']]
            genre_val = ", ".join(clean_genres) if clean_genres else None
        else:
            raw_str = _clean_str(raw_genre)
            if raw_str:
                clean_genres = [g.strip() for g in raw_str.split(',') if g.strip() and g.strip().lower() not in ['comic', 'comics']]
                genre_val = ", ".join(clean_genres) if clean_genres else None
            else:
                genre_val = None
        if genre_val:
            ET.SubElement(root, "Genre").text = genre_val

    # Tags
    if enabled_fields is None or "Tags" in enabled_fields:
        raw_tags = metadata.get("tags") or metadata.get("Tags")
        if isinstance(raw_tags, list):
            clean_tags = [t.strip() for t in raw_tags if t and t.strip().lower() not in ['comic', 'comics']]
            tags_val = ", ".join(clean_tags) if clean_tags else None
        else:
            raw_str = _clean_str(raw_tags)
            if raw_str:
                clean_tags = [t.strip() for t in raw_str.split(',') if t.strip() and t.strip().lower() not in ['comic', 'comics']]
                tags_val = ", ".join(clean_tags) if clean_tags else None
            else:
                tags_val = None
        if tags_val:
            ET.SubElement(root, "Tags").text = tags_val
            
    # 9. PageCount
    if enabled_fields is None or "PageCount" in enabled_fields:
        pages_val = _clean_str(metadata.get("pages") or metadata.get("page_count") or metadata.get("PageCount") or metadata.get("pageCount"))
        if pages_val:
            ET.SubElement(root, "PageCount").text = pages_val
            
    # 10. Characters
    if enabled_fields is None or "Characters" in enabled_fields:
        char_val = _clean_str(metadata.get("characters") or metadata.get("Characters"))
        if char_val:
            ET.SubElement(root, "Characters").text = char_val
            
    # 11. Teams
    if enabled_fields is None or "Teams" in enabled_fields:
        teams_val = _clean_str(metadata.get("teams") or metadata.get("Teams"))
        if teams_val:
            ET.SubElement(root, "Teams").text = teams_val
            
    # 12. Locations
    if enabled_fields is None or "Locations" in enabled_fields:
        loc_val = _clean_str(metadata.get("locations") or metadata.get("Locations"))
        if loc_val:
            ET.SubElement(root, "Locations").text = loc_val

    # 13. StoryArc
    if enabled_fields is None or "StoryArc" in enabled_fields:
        arc_val = _clean_str(metadata.get("story_arc") or metadata.get("StoryArc"))
        if arc_val:
            ET.SubElement(root, "StoryArc").text = arc_val

    # 14. StoryArcNumber
    if enabled_fields is None or "StoryArcNumber" in enabled_fields:
        arc_num_val = _clean_str(metadata.get("story_arc_number") or metadata.get("StoryArcNumber"))
        if arc_num_val:
            ET.SubElement(root, "StoryArcNumber").text = arc_num_val

    # 14b. StoryArcs (custom multi-arc list: "Arc A (#1); Arc B (#4)")
    if enabled_fields is None or "StoryArc" in enabled_fields or "StoryArcs" in enabled_fields:
        arcs_val = _clean_str(metadata.get("story_arcs") or metadata.get("StoryArcs"))
        if arcs_val:
            ET.SubElement(root, "StoryArcs").text = arcs_val

    # 15. Web
    if enabled_fields is None or "Web" in enabled_fields:
        web_val = _clean_str(metadata.get("web") or metadata.get("Web"))
        if web_val and web_val.startswith("http"):
            ET.SubElement(root, "Web").text = web_val

    # 16. AgeRating
    if enabled_fields is None or "AgeRating" in enabled_fields:
        age_val = _clean_str(metadata.get("age_rating") or metadata.get("AgeRating"))
        if age_val:
            ET.SubElement(root, "AgeRating").text = age_val

    # Metadata tracker tag
    src_url = _clean_str(metadata.get("source_url") or metadata.get("source") or "Unknown")
    existing_notes = _clean_str(metadata.get("notes"))
    notes_val = f"Tagged automatically via Tag Comics Now!. Source: {src_url}"
    if existing_notes:
        notes_val = f"{existing_notes}\n{notes_val}"
    ET.SubElement(root, "Notes").text = notes_val

    # Pretty print XML
    xml_str = ET.tostring(root, encoding="utf-8")
    parsed_xml = minidom.parseString(xml_str)
    return parsed_xml.toprettyxml(indent="  ")

def sidecar_path_for(file_path):
    """Return the adjacent ComicInfo.xml sidecar path for a comic file."""
    base, _ext = os.path.splitext(file_path)
    return base + ".ComicInfo.xml"


def write_comic_info_sidecar(file_path, xml_str):
    """
    Write ComicInfo.xml to an external file adjacent to the comic
    (e.g. 'My Comic.cbz' -> 'My Comic.ComicInfo.xml'), leaving the archive untouched.
    """
    out_path = sidecar_path_for(file_path)
    print(f"[*] Writing external sidecar {os.path.basename(out_path)}...")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(xml_str)
    print("[+] External ComicInfo.xml sidecar written successfully!")


def write_comic_info(file_path, xml_str, storage_mode="sidecar"):
    """
    Dispatch ComicInfo.xml writing based on the shared storage mode.
    'sidecar' -> external adjacent file only (archive untouched).
    anything else ('archive', etc.) -> embedded inside the CBZ.
    Non-CBZ formats (CBR/RAR/PDF/EPUB) always fall back to the sidecar.
    """
    if storage_mode == "sidecar" or file_path.lower().endswith((".cbr", ".pdf", ".epub")) or not zipfile.is_zipfile(file_path):
        write_comic_info_sidecar(file_path, xml_str)
    else:
        write_comic_info_to_cbz(file_path, xml_str)


def write_comic_info_to_cbz(cbz_path, xml_str):
    """
    Appends or updates the ComicInfo.xml file directly inside the CBZ archive
    using raw block copying to bypass decompression/recompression.
    """
    print(f"[*] Writing ComicInfo.xml to {os.path.basename(cbz_path)}...")
    parent_dir = os.path.dirname(os.path.abspath(cbz_path)) or "."
    temp_cbz = None

    try:
        with tempfile.NamedTemporaryFile(prefix=".comicinfo_", suffix=".tmp", dir=parent_dir, delete=False) as tf:
            temp_cbz = tf.name
        with zipfile.ZipFile(cbz_path, 'r') as yin:
            with zipfile.ZipFile(temp_cbz, 'w', compression=yin.compression) as yout:
                # Sort entries sequentially by header_offset
                infos = sorted(yin.infolist(), key=lambda x: x.header_offset)
                
                for i, entry in enumerate(infos):
                    if os.path.basename(entry.filename).lower() == "comicinfo.xml":
                        continue
                    
                    start = entry.header_offset
                    end = infos[i + 1].header_offset if i + 1 < len(infos) else yin.start_dir
                    
                    # Read and write raw compressed bytes
                    yin.fp.seek(start)
                    data = yin.fp.read(end - start)
                    
                    new_offset = yout.fp.tell()
                    yout.fp.write(data)
                    
                    # Update metadata offset and central directory lists
                    entry.header_offset = new_offset
                    yout.filelist.append(entry)
                    yout.NameToInfo[entry.filename] = entry
                
                # Reposition write pointer for writing the updated XML entry
                yout.start_dir = yout.fp.tell()
                yout.writestr("ComicInfo.xml", xml_str)
                
        # Replace original file with the updated temp file
        os.replace(temp_cbz, cbz_path)
        print("[+] ComicInfo.xml written successfully! CBZ updated.")
    except Exception as e:
        if temp_cbz and os.path.exists(temp_cbz):
            os.remove(temp_cbz)
        print(f"[-] Error writing XML to CBZ: {e}")
        raise e
