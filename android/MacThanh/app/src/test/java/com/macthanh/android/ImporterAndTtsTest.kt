package com.macthanh.android

import com.macthanh.android.audio.NeuralTtsCacheKeys
import com.macthanh.android.audio.NeuralVoiceCatalog
import com.macthanh.android.audio.NeuralVoiceGender
import com.macthanh.android.audio.NeuralVoiceEngine
import com.macthanh.android.audio.SentenceSplitter
import com.macthanh.android.audio.VoiceEngineFilter
import com.macthanh.android.audio.VoiceGenderFilter
import com.macthanh.android.data.EpubImporter
import com.macthanh.android.data.TxtImporter
import com.macthanh.android.data.parseBookBytes
import com.macthanh.android.ui.theme.READER_THEMES
import com.macthanh.android.ui.theme.readerThemeById
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class ImporterAndTtsTest {

    @Test
    fun sentenceSplitterSplitsVietnameseSentences() {
        val sentences = SentenceSplitter.split(
            listOf("Xin chào. Bạn khỏe không? Tốt lắm! Anh ấy nói: “Đi thôi!” Rồi rời đi.")
        )
        assertEquals(
            listOf(
                "Xin chào.",
                "Bạn khỏe không?",
                "Tốt lắm!",
                "Anh ấy nói: “Đi thôi!”",
                "Rồi rời đi."
            ),
            sentences.map { it.text }
        )
        assertEquals(listOf(0, 0, 0, 0, 0), sentences.map { it.paragraphIndex })
    }

    @Test
    fun sentenceSplitterNormalizesMarkdownAndUrls() {
        val normalized = SentenceSplitter.normalizeForSpeech("**Chương 1** https://example.com xin_chào")
        assertFalse(normalized.contains("*"))
        assertFalse(normalized.contains("https://"))
        assertTrue(normalized.contains("Chương 1"))
    }

    @Test
    fun sentenceSplitterCapsLongParagraph() {
        val long = "a".repeat(900)
        val sentences = SentenceSplitter.split(listOf(long))
        assertTrue(sentences.isNotEmpty())
        assertTrue(sentences.all { it.text.length <= 270 })
        assertEquals(900, sentences.sumOf { it.text.length })
    }

    @Test
    fun txtImporterParsesHeadingsStripsSpamAndDuplicateTitle() {
        val raw = """
            Tác giả: Nguyễn Văn A
            Nguồn: truyenfull.vn
            Chương 1: Khởi đầu
            Chương 1: Khởi đầu
            Trời tối ở Đại Khư, tuyệt đối đừng bước chân ra ngoài.
            https://spam.example.com
            Mời bạn đọc tiếp tại truyenfull.vn

            Chương 2: Tiếp diễn
            Chương 2: Tiếp diễn
            Thiếu niên bước ra khỏi thôn làng, mang theo thanh đao cũ.
        """.trimIndent()

        val book = TxtImporter.parse(raw, "truyen-thu.txt")
        assertEquals("truyen-thu", book.title)
        assertEquals(2, book.chapters.size)
        assertEquals("Chương 1: Khởi đầu", book.chapters[0].title)
        assertEquals(
            listOf("Trời tối ở Đại Khư, tuyệt đối đừng bước chân ra ngoài."),
            book.chapters[0].paragraphs
        )
        assertEquals("Chương 2: Tiếp diễn", book.chapters[1].title)
        assertEquals(
            listOf("Thiếu niên bước ra khỏi thôn làng, mang theo thanh đao cũ."),
            book.chapters[1].paragraphs
        )
    }

    @Test
    fun txtImporterFallsBackToSingleChapter() {
        val raw = "Một ngày nọ trời đẹp.\n\nCó người đi dạo quanh hồ."
        val book = TxtImporter.parse(raw, "Truyện lẻ.txt")
        assertEquals("Truyện lẻ", book.title)
        assertEquals(1, book.chapters.size)
        assertEquals("Chương 1", book.chapters[0].title)
        assertEquals(2, book.chapters[0].paragraphs.size)
    }

    @Test
    fun epubImporterReadsChaptersFromZip() {
        val bytes = buildEpub()
        val book = EpubImporter.parse(bytes, "fallback.epub")
        assertEquals("Thử Nghiệm", book.title)
        assertEquals("Tác Giả", book.author)
        assertEquals(2, book.chapters.size)
        assertEquals("Chương 1: Mở đầu", book.chapters[0].title)
        assertEquals("Chương 2: Tiếp diễn", book.chapters[1].title)
        assertTrue(book.chapters[0].paragraphs.joinToString(" ").contains("sương sớm"))
        assertTrue(book.chapters[1].paragraphs.joinToString(" ").contains("ngọn núi"))
    }

    @Test
    fun parseBookBytesDetectsEpub() {
        val book = parseBookBytes(buildEpub(), "truyen.epub")
        assertEquals(2, book.chapters.size)
    }

    @Test
    fun neuralVoiceCatalogSyncsNineCuratedVoicesAndLegacyIds() {
        assertEquals(9, NeuralVoiceCatalog.voices.size)
        assertEquals(
            5,
            NeuralVoiceCatalog.voices.count { it.gender == NeuralVoiceGender.FEMALE }
        )
        assertEquals(
            4,
            NeuralVoiceCatalog.voices.count { it.gender == NeuralVoiceGender.MALE }
        )
        assertEquals("tiktok-huong", NeuralVoiceCatalog.DEFAULT_VOICE_ID)
        assertEquals("tiktok-huong", NeuralVoiceCatalog.voices.first().id)
        assertEquals("tiktok-bv074", NeuralVoiceCatalog.resolveVoiceId("BV074_streaming"))
        assertEquals(
            2,
            NeuralVoiceCatalog.voices.count { it.engine == NeuralVoiceEngine.GEMINI }
        )
        assertEquals("edge-ava", NeuralVoiceCatalog.resolveVoiceId("en-US-AvaMultilingualNeural"))
        assertEquals("edge-brian", NeuralVoiceCatalog.resolveVoiceId("en-US-BrianMultilingualNeural"))
        assertEquals("edge-emma", NeuralVoiceCatalog.resolveVoiceId("en-US-EmmaMultilingualNeural"))
        assertEquals("tiktok-bv075", NeuralVoiceCatalog.resolveVoiceId("vi-VN-NamMinhNeural"))
        assertEquals("tiktok-huong", NeuralVoiceCatalog.resolveVoiceId("khong-ton-tai"))
        assertEquals("tiktok-huong", NeuralVoiceCatalog.resolveVoiceId(null))
    }

    @Test
    fun neuralVoicePickerFilterSupportsSearchGenderAndEngine() {
        assertEquals(5, NeuralVoiceCatalog.filter(gender = VoiceGenderFilter.FEMALE).size)
        assertEquals(4, NeuralVoiceCatalog.filter(gender = VoiceGenderFilter.MALE).size)
        assertEquals(
            6,
            NeuralVoiceCatalog.filter(engineFilter = VoiceEngineFilter.NATIVE_VI).size
        )
        assertEquals(
            7,
            NeuralVoiceCatalog.filter(engineFilter = VoiceEngineFilter.FREE).size
        )
        val aiVoices = NeuralVoiceCatalog.filter(engineFilter = VoiceEngineFilter.AI_STUDIO)
        assertEquals(2, aiVoices.size)
        assertTrue(aiVoices.all { it.engine == NeuralVoiceEngine.GEMINI })

        val femaleNorth = NeuralVoiceCatalog.filter(
            query = "nữ bắc",
            gender = VoiceGenderFilter.FEMALE
        )
        assertTrue(femaleNorth.any { it.id == "tiktok-huong" })
        assertTrue(femaleNorth.any { it.id == "tiktok-bv074" })
        assertTrue(femaleNorth.any { it.id == "pro-nu-bac-sang" })
        assertTrue(NeuralVoiceCatalog.filter(query = "trầm ấm").any { it.id == "tiktok-huong" })
        assertTrue(NeuralVoiceCatalog.filter(query = "miền nam").any { it.id == "tiktok-bv560" })
        assertTrue(NeuralVoiceCatalog.filter(query = "không khớp gì").isEmpty())
    }

    @Test
    fun elevenReaderThemesAndSpeechNormalizationWork() {
        assertEquals(11, READER_THEMES.size)
        assertEquals("Osaka Đêm", readerThemeById("solarized-osaka-dark").label)
        assertEquals("Osaka Sáng", readerThemeById("solarized-osaka-light").label)

        val cleaned = SentenceSplitter.normalizeForSpeech("tr\u043Eng ph\u00F2ng TRong KHông AI VIP")
        assertTrue(cleaned.contains("trong phòng trong không"))
        assertTrue(cleaned.contains("AI"))
        assertTrue(cleaned.contains("VIP"))
    }

    @Test
    fun neuralVoiceRateModeFollowsActualEngineHeader() {
        assertFalse(NeuralVoiceCatalog.usesClientSideRate("edge"))
        assertFalse(NeuralVoiceCatalog.usesClientSideRate("azure"))
        assertTrue(NeuralVoiceCatalog.usesClientSideRate("tiktok"))
        assertTrue(NeuralVoiceCatalog.usesClientSideRate("gemini"))
        assertTrue(NeuralVoiceCatalog.usesClientSideRate("gtranslate"))
        assertEquals(0, NeuralVoiceCatalog.serverPitchFromMultiplier(1.0f))
        assertEquals(10, NeuralVoiceCatalog.serverPitchFromMultiplier(1.1f))
        assertEquals(-10, NeuralVoiceCatalog.serverPitchFromMultiplier(0.9f))
        assertEquals(20, NeuralVoiceCatalog.serverPitchFromMultiplier(2.0f))
    }

    @Test
    fun neuralTtsCacheKeyNormalizesNonEdgeRates() {
        val edgeKey1 = NeuralTtsCacheKeys.keyFor("edge-emma", 1.0f, 0, "Xin chào.")
        val edgeKey2 = NeuralTtsCacheKeys.keyFor("edge-emma", 1.2f, 0, "Xin chào.")
        val tiktokKey1 = NeuralTtsCacheKeys.keyFor("tiktok-huong", 1.0f, 0, "Xin chào.")
        val tiktokKey2 = NeuralTtsCacheKeys.keyFor("tiktok-huong", 1.5f, 0, "Xin chào.")
        assertEquals(64, edgeKey1.length)
        assertTrue(edgeKey1 != edgeKey2)
        assertEquals(tiktokKey1, tiktokKey2)
    }

    private fun buildEpub(): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            fun put(name: String, content: String) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(content.toByteArray(Charsets.UTF_8))
                zip.closeEntry()
            }
            put("mimetype", "application/epub+zip")
            put(
                "META-INF/container.xml",
                """<?xml version="1.0"?>
                   <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
                     <rootfiles>
                       <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
                     </rootfiles>
                   </container>"""
            )
            put(
                "OEBPS/content.opf",
                """<?xml version="1.0" encoding="UTF-8"?>
                   <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
                     <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                       <dc:title>Thử Nghiệm</dc:title>
                       <dc:creator>Tác Giả</dc:creator>
                       <dc:description>Mô tả thử nghiệm</dc:description>
                     </metadata>
                     <manifest>
                       <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
                       <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
                       <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
                     </manifest>
                     <spine>
                       <itemref idref="ch1"/>
                       <itemref idref="ch2"/>
                     </spine>
                   </package>"""
            )
            val prose1 = "Buổi sáng hôm ấy sương sớm còn đọng trên những cánh lá ven rừng " +
                "và tiếng chim hót vang khắp thung lũng yên bình nơi ấy."
            val prose2 = "Đoàn người lữ hành vượt qua ngọn núi cao phủ đầy tuyết trắng " +
                "để tìm đến ngôi làng cổ tích nằm bên kia sườn dốc mờ sương."
            put(
                "OEBPS/ch1.xhtml",
                """<html><head><title>Chương 1</title></head><body>
                   <h1>Chương 1: Mở đầu</h1>
                   <p>$prose1</p>
                   </body></html>"""
            )
            put(
                "OEBPS/ch2.xhtml",
                """<html><head><title>Chương 2</title></head><body>
                   <h1>Chương 2: Tiếp diễn</h1>
                   <p>$prose2</p>
                   </body></html>"""
            )
            put(
                "OEBPS/nav.xhtml",
                """<html><body><nav epub:type="toc"><ol>
                   <li><a href="ch1.xhtml">Chương 1: Mở đầu</a></li>
                   <li><a href="ch2.xhtml">Chương 2: Tiếp diễn</a></li>
                   </ol></nav></body></html>"""
            )
        }
        return out.toByteArray()
    }
}
