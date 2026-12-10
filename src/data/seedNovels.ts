import type { Chapter, Novel } from "@/types/novel";
import { stripDuplicateChapterTitle } from "@/lib/db/importer";

const SEED_TIMESTAMP = 1765300000000;

function encodeSvgDataUrl(svg: string): string {
  const compact = svg.replace(/\s+/g, " ").trim();
  return `data:image/svg+xml;utf8,${encodeURIComponent(compact)}`;
}

function countWords(paragraphs: string[]): number {
  return paragraphs
    .join(" ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function createChapter(
  novelId: string,
  index: number,
  title: string,
  paragraphs: string[]
): Chapter {
  const cleanedParagraphs = stripDuplicateChapterTitle(title, paragraphs);
  return {
    id: `${novelId}::${index}`,
    novelId,
    index,
    title,
    paragraphs: cleanedParagraphs,
    wordCount: countWords(cleanedParagraphs),
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
  };
}

// ---------------------------------------------------------------------------
// Bespoke SVG Covers (Zero external URLs, pure UTF-8 SVG Data URLs)
// ---------------------------------------------------------------------------

const MUC_THAN_KY_COVER = encodeSvgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560" width="400" height="560">
  <defs>
    <linearGradient id="mtk-bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#171222"/>
      <stop offset="55%" stop-color="#2B1B36"/>
      <stop offset="100%" stop-color="#572620"/>
    </linearGradient>
    <radialGradient id="mtk-moon" cx="50%" cy="34%" r="36%">
      <stop offset="0%" stop-color="#F6DC9D" stop-opacity="0.92"/>
      <stop offset="55%" stop-color="#CFA25F" stop-opacity="0.36"/>
      <stop offset="100%" stop-color="#171222" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="mtk-gold" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#F6DC9D"/>
      <stop offset="100%" stop-color="#B07A2E"/>
    </linearGradient>
    <linearGradient id="mtk-spine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.38"/>
      <stop offset="28%" stop-color="#FFFFFF" stop-opacity="0.12"/>
      <stop offset="52%" stop-color="#000000" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="400" height="560" fill="url(#mtk-bg)"/>
  <circle cx="200" cy="188" r="145" fill="url(#mtk-moon)"/>
  <circle cx="200" cy="188" r="68" fill="none" stroke="#CFA25F" stroke-width="1.4" stroke-opacity="0.55"/>
  <circle cx="200" cy="188" r="88" fill="none" stroke="#F6DC9D" stroke-width="1" stroke-dasharray="5 7" stroke-opacity="0.4"/>
  <path d="M0 370 Q95 312 190 356 T400 332 L400 560 L0 560 Z" fill="#120E1B" opacity="0.9"/>
  <path d="M0 415 Q130 372 245 410 T400 396 L400 560 L0 560 Z" fill="#0B0810"/>
  <path d="M189 128 L200 96 L211 128 L204 264 L196 264 Z" fill="url(#mtk-gold)" opacity="0.88"/>
  <rect x="0" y="0" width="32" height="560" fill="url(#mtk-spine)"/>
  <rect x="20" y="20" width="360" height="520" rx="12" fill="none" stroke="#CFA25F" stroke-opacity="0.4" stroke-width="1.3"/>
  <rect x="28" y="28" width="344" height="504" rx="8" fill="none" stroke="#CFA25F" stroke-opacity="0.18" stroke-width="0.9"/>
  <text x="200" y="66" text-anchor="middle" fill="#F6DC9D" font-size="11.5" font-family="Georgia, serif" letter-spacing="4" opacity="0.86">HUYỀN HUYỄN ĐÔNG PHƯƠNG</text>
  <text x="200" y="452" text-anchor="middle" fill="#FBF5E6" font-size="37" font-weight="700" font-family="Georgia, serif" letter-spacing="2">MỤC THẦN KÝ</text>
  <line x1="168" y1="470" x2="232" y2="470" stroke="#CFA25F" stroke-opacity="0.48" stroke-width="1"/>
  <text x="200" y="494" text-anchor="middle" fill="#CFA25F" font-size="15.5" font-family="Georgia, serif" letter-spacing="1.2">Trạch Trư</text>
  <text x="200" y="522" text-anchor="middle" fill="#CFA25F" font-size="9" font-family="Georgia, serif" letter-spacing="3.5" opacity="0.58">MẶC THANH</text>
</svg>
`);

const KIEM_LAI_COVER = encodeSvgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560" width="400" height="560">
  <defs>
    <linearGradient id="kl-bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0D1C22"/>
      <stop offset="50%" stop-color="#1B343D"/>
      <stop offset="100%" stop-color="#244755"/>
    </linearGradient>
    <linearGradient id="kl-mist" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#E2E8F0" stop-opacity="0.04"/>
      <stop offset="50%" stop-color="#CBD5E1" stop-opacity="0.2"/>
      <stop offset="100%" stop-color="#E2E8F0" stop-opacity="0.04"/>
    </linearGradient>
    <linearGradient id="kl-blade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#F8FAFC"/>
      <stop offset="100%" stop-color="#94A3B8"/>
    </linearGradient>
    <linearGradient id="kl-spine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.38"/>
      <stop offset="28%" stop-color="#FFFFFF" stop-opacity="0.12"/>
      <stop offset="52%" stop-color="#000000" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="400" height="560" fill="url(#kl-bg)"/>
  <circle cx="288" cy="142" r="50" fill="#E2E8F0" opacity="0.16"/>
  <path d="M0 322 Q120 264 220 308 T400 282 L400 560 L0 560 Z" fill="#0F232C" opacity="0.84"/>
  <path d="M0 382 Q150 342 260 376 T400 362 L400 560 L0 560 Z" fill="#09151B"/>
  <rect x="0" y="296" width="400" height="40" fill="url(#kl-mist)"/>
  <path d="M200 94 L207 117 L205 314 L195 314 L193 117 Z" fill="url(#kl-blade)"/>
  <rect x="176" y="314" width="48" height="7" rx="3" fill="#CFA25F"/>
  <rect x="196" y="321" width="8" height="34" rx="2" fill="#785020"/>
  <rect x="0" y="0" width="32" height="560" fill="url(#kl-spine)"/>
  <rect x="20" y="20" width="360" height="520" rx="12" fill="none" stroke="#9BB0C1" stroke-opacity="0.38" stroke-width="1.3"/>
  <rect x="28" y="28" width="344" height="504" rx="8" fill="none" stroke="#9BB0C1" stroke-opacity="0.18" stroke-width="0.9"/>
  <text x="200" y="66" text-anchor="middle" fill="#CBD5E1" font-size="11.5" font-family="Georgia, serif" letter-spacing="4" opacity="0.86">TIÊN HIỆP · KIẾM ĐẠO</text>
  <text x="200" y="452" text-anchor="middle" fill="#F4F7FA" font-size="40" font-weight="700" font-family="Georgia, serif" letter-spacing="4">KIẾM LAI</text>
  <line x1="168" y1="470" x2="232" y2="470" stroke="#9BB0C1" stroke-opacity="0.45" stroke-width="1"/>
  <text x="200" y="494" text-anchor="middle" fill="#B6C6D4" font-size="15.5" font-family="Georgia, serif" letter-spacing="1">Phong Hỏa Hí Chư Hầu</text>
  <text x="200" y="522" text-anchor="middle" fill="#9BB0C1" font-size="9" font-family="Georgia, serif" letter-spacing="3.5" opacity="0.58">MẶC THANH</text>
</svg>
`);

const DAO_QUY_DI_TIEN_COVER = encodeSvgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560" width="400" height="560">
  <defs>
    <linearGradient id="dq-bg" x1="0" y1="0" x2="0.8" y2="1">
      <stop offset="0%" stop-color="#13080A"/>
      <stop offset="55%" stop-color="#270C11"/>
      <stop offset="100%" stop-color="#0B090C"/>
    </linearGradient>
    <radialGradient id="dq-eye" cx="50%" cy="38%" r="34%">
      <stop offset="0%" stop-color="#DC2626" stop-opacity="0.62"/>
      <stop offset="60%" stop-color="#7F1D1D" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#13080A" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="dq-spine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.42"/>
      <stop offset="28%" stop-color="#FFFFFF" stop-opacity="0.1"/>
      <stop offset="52%" stop-color="#000000" stop-opacity="0.2"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="400" height="560" fill="url(#dq-bg)"/>
  <circle cx="200" cy="205" r="145" fill="url(#dq-eye)"/>
  <path d="M122 205 Q200 142 278 205 Q200 268 122 205 Z" fill="none" stroke="#FCA5A5" stroke-width="1.8" stroke-opacity="0.64"/>
  <circle cx="200" cy="205" r="24" fill="#991B1B" stroke="#FCA5A5" stroke-width="1.4"/>
  <circle cx="200" cy="205" r="9" fill="#090506"/>
  <path d="M200 84 L200 128 M200 282 L200 338 M96 205 L112 205 M288 205 L304 205" stroke="#DC2626" stroke-width="1.4" stroke-opacity="0.5"/>
  <rect x="0" y="0" width="32" height="560" fill="url(#dq-spine)"/>
  <rect x="20" y="20" width="360" height="520" rx="12" fill="none" stroke="#B91C1C" stroke-opacity="0.44" stroke-width="1.3"/>
  <rect x="28" y="28" width="344" height="504" rx="8" fill="none" stroke="#B91C1C" stroke-opacity="0.2" stroke-width="0.9"/>
  <text x="200" y="66" text-anchor="middle" fill="#FCA5A5" font-size="11.5" font-family="Georgia, serif" letter-spacing="4" opacity="0.86">KỲ ẢO · HUYỀN NGHI</text>
  <text x="200" y="450" text-anchor="middle" fill="#FEE2E2" font-size="31" font-weight="700" font-family="Georgia, serif" letter-spacing="2">ĐẠO QUỶ DỊ TIÊN</text>
  <line x1="168" y1="468" x2="232" y2="468" stroke="#F87171" stroke-opacity="0.45" stroke-width="1"/>
  <text x="200" y="492" text-anchor="middle" fill="#F87171" font-size="15.5" font-family="Georgia, serif" letter-spacing="1.2">Hồ Vĩ Bút</text>
  <text x="200" y="522" text-anchor="middle" fill="#FCA5A5" font-size="9" font-family="Georgia, serif" letter-spacing="3.5" opacity="0.55">MẶC THANH</text>
</svg>
`);

// ---------------------------------------------------------------------------
// Chapters Data (3 rich Vietnamese chapters per novel, ~700-950 words each)
// ---------------------------------------------------------------------------

const MUC_THAN_KY_CHAPTERS: Chapter[] = [
  createChapter("muc-than-ky", 1, "Chương 1: Trời tối đừng ra ngoài", [
    "Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm. Khi vầng thái dương đỏ sẫm như khối đồng nung vừa khuất hẳn sau dãy núi đá lởm chởm phía tây, từng dải sương xám từ lòng khe sâu lập tức trườn lên, đặc quánh như mực tàu pha loãng, nuốt chửng mọi đường nét của rừng cây cổ thụ và những phiến đá dựng đứng bên bờ Dũng Giang.",
    "Trong Tàn Lão Thôn nằm lọt thỏm giữa vòng thung lũng, ánh lửa từ những chiếc đèn lồng đá bắt đầu bập bùng sáng lên. Ngọn lửa ấy không mang sắc vàng ấm áp như ánh nến nơi phố thị phồn hoa, mà tỏa ra thứ ánh sáng xanh biếc lành lạnh, chiếu rọi lên bốn pho tượng đá sứt mẻ đứng trấn giữ bốn góc làng. Chỉ khi ánh sáng xanh từ tượng đá lan ra, kết thành một màn sương mỏng bao bọc lấy vài chục nóc nhà tranh vách đất, tiếng gió rít ngoài thung lũng mới thôi không còn nghe như tiếng ai đang gào khóc.",
    "Tần Mục ngồi trên bậc đá trước cửa nhà Tư bà bà, hai tay chống cằm, đôi mắt đen láy chăm chú nhìn ra ranh giới giữa vùng sáng và vùng tối. Cậu năm nay đã mười một tuổi, thân hình rắn rỏi nhờ quanh năm theo đám người già trong thôn luyện công, chạy nhảy trên triền núi và lội suối bắt cá. Từ lúc còn nằm trong tã lót được Tư bà bà nhặt về bên bờ Dũng Giang, câu đầu tiên mà cậu nghe đi nghe lại suốt mười một năm trời vẫn luôn là lời dặn dò khắc cốt ghi tâm: trời tối ở Đại Khư, tuyệt đối không được bước chân ra ngoài.",
    "Bên trong gian bếp nhỏ, mùi thuốc bắc đắng ngắt quyện với mùi thịt thú rừng nướng chín đang tỏa ra ngào ngạt. Dược sư ngồi cạnh bếp lò, khuôn mặt ông bị hủy hoại đến nỗi không còn nhìn rõ ngũ quan, chỉ thấy đôi mắt sáng quắc sau lớp khăn vải thô vẫn đang cẩn thận khuấy đều nồi cao đen đặc. Thỉnh thoảng ông lại ném thêm vài nhánh cỏ khô có lá răng cưa vào lửa, khiến ngọn khói bốc lên mang theo mùi hương thanh mát lạ kỳ, xua tan bớt cảm giác ẩm lạnh đang thấm qua khe cửa.",
    "“Mục nhi, vào uống chén canh bổ nguyên khí đi,” Tư bà bà cất giọng khàn khàn từ trong nhà vọng ra. Bà bước ra thềm, lưng còng xuống như một thân cây khô bị gió bão quật cong, nhưng bàn tay cầm chiếc muôi gỗ lại vững vàng không hề run rẩy. “Hôm nay con chạy theo Mã gia luyện quyền suốt nửa ngày, gân cốt hẳn đã mỏi nhừ rồi. Đừng nhìn ra ngoài nữa, màn đêm ở Đại Khư không phải thứ mà đôi mắt phàm trần có thể dòm ngó.”",
    "Tần Mục vâng dạ một tiếng, đứng dậy phủi bụi trên ống quần vải thô rồi bước vào nhà. Nhưng ngay khoảnh khắc cậu quay lưng lại, phía ngoài ranh giới ánh sáng của tượng đá bỗng vang lên một tiếng động rất khẽ, giống như tiếng móng vuốt cào nhẹ lên mặt đá ướt. Cậu khựng lại trong tích tắc, tai vểnh lên lắng nghe. Trong màn đêm dày đặc kia, dường như có vô số bóng hình lờ mờ đang lướt qua giữa làn sương, lặng lẽ quan sát ngôi làng nhỏ bé giống như đàn sói đói đứng bên ngoài vòng lửa trại.",
    "“Đừng để tâm,” Thọt gia không biết từ lúc nào đã chống nạng gỗ đứng tựa bên khung cửa sổ. Ông chỉ còn một chân, ống quần bên trái buông thõng trống rỗng, nhưng nụ cười trên môi lại luôn mang vẻ bất cần đời. “Đám ma quỷ trong bóng tối Đại Khư đói khát cả ngàn năm nay rồi, thấy hơi người sống tất nhiên sẽ thèm thuồng. Chỉ cần tượng đá chưa tắt lửa, bọn chúng không dám bước qua nửa bước đâu.”",
    "Tần Mục gật đầu, bưng chén thuốc nóng hổi Dược sư vừa rót đưa tới, ngửa cổ uống cạn một hơi. Vị đắng chát xộc thẳng lên mũi, ngay sau đó lại hóa thành một luồng nhiệt ấm áp chảy dọc theo cổ họng, lan tỏa xuống tận đan điền rồi tỏa ra tứ chi. Toàn thân cậu khẽ run lên, từng thớ cơ vừa đau nhức ban chiều bỗng trở nên thư thái lạ thường, như được ngâm mình trong dòng suối ấm.",
    "Đêm hôm ấy, khi cả Tàn Lão Thôn chìm vào giấc ngủ sâu dưới ánh sáng xanh dịu của bốn pho tượng đá, Tần Mục nằm trên chiếc giường gỗ cứng, lắng nghe tiếng Dũng Giang ầm ầm chảy xiết ở đằng xa. Cậu khẽ sờ lên khối ngọc bội cổ đeo trước ngực — kỷ vật duy nhất còn sót lại từ ngày Tư bà bà nhặt được cậu trôi dạt trên dòng sông. Mặt ngọc lạnh lẽo bỗng nhiên hơi ấm lên một chút, tựa như đang đáp lại nhịp đập trái tim của thiếu niên.",
    "Ngoài kia, sương đêm vẫn cuồn cuộn trôi. Thế giới rộng lớn bên ngoài Đại Khư rốt cuộc trông như thế nào? Vì sao những bậc cao nhân đầy bí ẩn trong Tàn Lão Thôn, người thì mù, người thì điếc, người thì cụt tay gãy chân, lại cùng nhau ẩn cư nơi chốn hoang vu này? Tần Mục nhắm mắt lại, trong lòng thầm nhủ rằng sớm muộn gì cũng có một ngày, cậu sẽ tự mình bước qua màn sương tối kia để đi tìm câu trả lời."
  ]),
  createChapter("muc-than-ky", 2, "Chương 2: Tàn Lão Thôn và chín vị sư phụ", [
    "Sáng sớm ở Đại Khư, khi tia nắng đầu tiên vừa xé toạc màn sương đêm, cả Tàn Lão Thôn đã rộn ràng tiếng bước chân và tiếng quát tháo luyện công. Bốn pho tượng đá ở bốn góc làng dần thu lại ánh sáng xanh biếc, trở về dáng vẻ im lìm cổ kính như đã đứng ở đó tự ngàn đời.",
    "Tần Mục thức dậy từ lúc trời còn mờ đất, vội vã rửa mặt bằng gáo nước giếng mát lạnh rồi chạy thẳng ra bãi đất trống đầu thôn. Ở đó, Mã gia đã đứng đợi sẵn từ bao giờ. Ông lão chỉ còn lại một cánh tay trái, nhưng khi ông thu thế đứng tấn, cả vùng không khí xung quanh dường như cũng đông đặc lại theo từng nhịp hô hấp trầm hùng.",
    "“Tối qua ngươi lại lén tập thêm Lôi Âm Bát Thức phải không?” Mã gia không quay đầu lại, giọng nói trầm đục vang lên như tiếng chuông đồng. “Nhịp thở còn chưa ổn, bước chân đã vội dồn lực. Quyền pháp không phải trò múa may cho đẹp mắt, một quyền đánh ra phải giống như sấm nổ giữa trời quang, không cho đối thủ cơ hội kịp chớp mắt.”",
    "Tần Mục gãi đầu cười hì hì, lập tức chỉnh lại thế đứng, hai chân giang rộng bằng vai, hông hạ thấp, bắt đầu đánh lại từng thức một. Cậu biết rõ tính cách của từng vị trưởng bối trong thôn. Tuy mọi người gọi họ là những kẻ tàn tật sống sót ở Đại Khư, nhưng suốt những năm tháng trưởng thành, chính chín vị lão nhân kỳ lạ ấy đã thay nhau truyền thụ cho cậu những bản lĩnh kinh thiên động địa.",
    "Mã gia dạy cậu quyền pháp, mỗi cú đấm đều ẩn chứa tiếng sấm rền vang. Thọt gia dạy cậu thân pháp và cách trốn chạy, bước chân nhẹ bỗng như gió lướt trên ngọn cỏ, đến mức ngay cả chim ưng trên trời cũng khó lòng bắt kịp bóng dáng. Đồ tể chuyên mổ lợn ở đầu chợ lại dạy cậu đao pháp, hai thanh sát trư đao trong tay ông có thể chẻ đôi cả tảng đá xanh chỉ bằng một nhát chém tưởng chừng hờ hững.",
    "Còn người mù cầm chiếc gậy trúc gõ lách cách mỗi buổi chiều lại dạy cậu cách lắng nghe âm thanh của gió, của nước, của nhịp tim kẻ địch cách xa cả trăm trượng. Người câm nơi lò rèn quanh năm chỉ dùng búa gõ vào đe sắt, dạy cậu rèn đúc binh khí và rèn luyện sức bền của gân cốt. Dược sư dạy cậu nhận biết hàng ngàn loại thảo dược độc địa lẫn linh đan diệu dược trong núi sâu. Ngay cả Tư bà bà suốt ngày ngồi may vá cũng dạy cậu cách thêu thùa — mà theo lời bà, đường kim mũi chỉ khéo léo còn sắc bén hơn cả phi châm đoạt mạng.",
    "Đến giữa trưa, khi mặt trời lên cao chiếu rọi xuống dòng Dũng Giang đỏ ngầu phù sa, Tần Mục mới được phép nghỉ tay. Cậu ngồi bệt xuống bên tảng đá lớn cạnh bến nước, mồ hôi ướt đẫm chiếc áo vải thô, thở hổn hển nhưng ánh mắt vẫn tràn đầy hưng phấn. Phía bên kia bờ sông, rừng rậm nguyên sinh trải dài bất tận, thỉnh thoảng lại vang lên tiếng gầm rú trầm đục của những loài dị thú khổng lồ.",
    "“Mục nhi, lại đây ăn cơm nắm,” người câm từ lò rèn bước tới, đặt xuống bên cạnh cậu một bọc lá chuối còn ấm nóng và một ống tre đựng nước suối ngọt lành. Ông không nói được, chỉ ra hiệu bằng tay hỏi xem hôm nay cậu đã luyện thông được mấy đường kinh mạch.",
    "Tần Mục mở bọc lá, cắn một miếng cơm nếp dẻo thơm trộn thịt khô, rồi lắc đầu nói thật: “Vẫn chưa phá được Linh Thai bích lũy, Thúc thúc ạ. Dược sư nói thể chất của con thuộc loại Phàm Thể bình thường nhất trong thiên hạ, muốn mở ra Linh Thai để bước vào con đường tu luyện e rằng khó hơn người thường gấp trăm lần.”",
    "Nghe đến hai chữ Phàm Thể, bàn tay thô ráp đầy vết chai sạn của người câm khựng lại một nhịp. Ông nhìn cậu bé hồi lâu, trong đôi mắt vốn lặng như mặt nước giếng cổ bỗng lóe lên một tia sáng kỳ lạ, vừa như thương cảm, lại vừa như mang theo một niềm kiêu hãnh sâu xa nào đó không thể nói thành lời. Ông vỗ nhẹ lên vai Tần Mục, rồi chỉ tay lên bầu trời xanh thẳm phía trên dãy núi cao.",
    "Tần Mục ngẩng đầu nhìn theo. Trên nền trời trong vắt, từng đám mây trắng đang cuồn cuộn trôi về phương đông. Cậu không hiểu hết ẩn ý trong cái chỉ tay của người câm, nhưng trong lòng bỗng dâng lên một cảm giác rạo rực khó tả. Phàm Thể thì sao chứ? Trong Tàn Lão Thôn này, có ai mà chẳng mang trên mình những khiếm khuyết không thể bù đắp, vậy mà họ vẫn hiên ngang sống sót giữa chốn Đại Khư tử địa suốt bao nhiêu năm qua. Đã là đệ tử của Tàn Lão Thôn, cậu nhất định sẽ tìm ra con đường của riêng mình."
  ]),
  createChapter("muc-than-ky", 3, "Chương 3: Lần đầu vượt sông Dũng Giang", [
    "Cơn mưa đầu mùa trút xuống Đại Khư vào một buổi chiều oi ả, khiến mặt nước Dũng Giang dâng cao cuồn cuộn, đục ngầu bùn đất và cành cây mục. Gió thổi qua khe núi mang theo mùi tanh nồng đặc trưng của thủy quái ẩn mình dưới đáy sâu.",
    "Tần Mục đứng trên mũi chiếc thuyền gỗ nhỏ do Đồ tể tự tay đóng, hai tay nắm chặt mái chèo, ánh mắt cảnh giác quan sát mặt sông đang sủi bọt trắng xóa. Đây là lần đầu tiên cậu được trưởng bối cho phép một mình chèo thuyền sang bờ bên kia để hái một loại cỏ máu mọc trên vách đá dựng đứng — vị thuốc cuối cùng mà Dược sư cần để hoàn thành mẻ cao tẩy tủy cho cậu.",
    "“Nhớ kỹ lời ta dặn,” giọng nói khàn khàn của Người mù như vẫn còn văng vẳng bên tai cậu trước lúc rời bến. “Dưới lòng Dũng Giang có rất nhiều thứ không thích ánh nắng mặt trời. Khi mái chèo chạm vào vật gì mềm nhũn, đừng hoảng sợ rút lên ngay, cứ giữ nguyên nhịp chèo mà lướt qua. Chỉ khi nào mặt nước đổi sang màu xanh lục, lập tức ném túi bột hùng hoàng xuống.”",
    "Chiếc thuyền nhỏ chao đảo dữ dội giữa dòng nước xiết. Tần Mục vận dụng Thọt gia bộ pháp ngay trên mặt ván thuyền trơn trượt, giữ cho trọng tâm cơ thể vững như bàn thạch. Cậu hít sâu một hơi, điều động chút nguyên khí ít ỏi vừa tích tụ được từ bài quyền của Mã gia truyền xuống hai cánh tay, đẩy mạnh mái chèo. Con thuyền rẽ sóng lao vút về phía trước, nhanh như một mũi tên rời cung.",
    "Khi thuyền vừa đi được quá nửa dòng sông, mặt nước phía bên phải bỗng nhiên nổi lên một chuỗi bong bóng lớn bằng cái bát ăn cơm. Ngay sau đó, một cái bóng đen thẫm dài hơn ba trượng lặng lẽ trườn qua ngay dưới đáy thuyền, làm thân gỗ rung lên bần bật. Nước sông xung quanh thoáng chốc lạnh buốt như băng.",
    "Tim Tần Mục đập thình thịch trong lồng ngực, nhưng cậu vẫn cắn chặt răng, không hề rối loạn. Bàn tay trái của cậu khẽ chạm vào chuôi thanh dao mổ lợn giắt bên hông — món quà Đồ tể tặng riêng cho chuyến đi này, còn tay phải vẫn giữ nguyên tốc độ chèo đều đặn. Con quái vật dưới nước dường như chỉ tò mò ngửi thấy hơi người sống, lượn quanh chiếc thuyền hai vòng rồi chậm rãi chìm xuống đáy sâu tối tăm.",
    "Thoát khỏi vùng nước xoáy, chiếc thuyền cuối cùng cũng cập vào bãi đá lởm chởm bên bờ bắc. Tần Mục nhanh nhẹn nhảy lên bờ, kéo thuyền giấu kỹ vào một hốc đá khuất sau bụi lau sậy rậm rạp, rồi ngẩng đầu nhìn lên vách núi cao sừng sững trước mặt. Trên những khe nứt ẩm ướt giữa lưng chừng vách đá, từng chùm cỏ lá đỏ thẫm như máu đang đung đưa trong gió mưa, tỏa ra một thứ ánh sáng dìu dịu.",
    "Không chần chừ, cậu buộc chặt dây thừng quanh eo, hai chân đạp mạnh vào vách đá, thân hình thoăn thoắt leo lên như một con vượn núi. Mưa tạt vào mặt rát buốt, đá trơn như đổ mỡ, nhưng từng động tác bám víu và bật nhảy của cậu đều chính xác đến từng tấc. Khi tay vừa chạm tới khóm cỏ máu đầu tiên, từ trong hang đá tối om phía trên bỗng vang lên một tiếng rít chói tai.",
    "Một con dị cầm lông xanh mỏ sắt lao vụt ra, đôi cánh sải rộng hơn một trượng quật thẳng vào mặt Tần Mục. Trong khoảnh khắc ngàn cân treo sợi tóc, cậu không lùi mà tiến, chân trái đạp mạnh vào gờ đá làm điểm tựa, tay phải rút phắt thanh dao mổ lợn từ thắt lưng ra, chém ngang một đường gọn lỏm theo đúng thế đao Đồ tể vẫn dạy mỗi sáng.",
    "Ánh thép lóe lên giữa màn mưa xám xịt. Một tiếng phập vang lên, con dị cầm kêu thét một tiếng thảm thiết, rơi thẳng xuống dòng Dũng Giang đang cuồn cuộn bên dưới, lập tức bị làn nước đỏ nuốt chửng. Tần Mục thở phào nhẹ nhõm, nhanh tay hái trọn vẹn ba khóm cỏ máu cho vào ống tre đeo sau lưng, rồi tụt nhanh xuống chân núi.",
    "Khi cậu chèo thuyền trở về đến bến cũ của Tàn Lão Thôn, trời đã ngả sang màu tím sẫm của buổi hoàng hôn. Trên bờ, Tư bà bà và Dược sư đang đứng đợi dưới ánh đèn lồng xanh vừa được thắp sáng. Nhìn thấy thiếu niên toàn thân ướt sũng nhưng đôi mắt sáng rực bước lên bờ, khóe môi nứt nẻ của Dược sư khẽ nhếch lên một nụ cười hiếm hoi.",
    "“Làm tốt lắm, tiểu tử,” ông lão gật đầu nhận lấy ống tre. “Đêm nay, chúng ta sẽ thử phá vỡ cái gọi là Phàm Thể này xem sao.”"
  ]),
];

const KIEM_LAI_CHAPTERS: Chapter[] = [
  createChapter("kiem-lai", 1, "Chương 1: Thiếu niên ngõ Nê Bình", [
    "Ngõ Nê Bình ở trấn nhỏ thuộc Ly Châu Động Thiên quanh năm đều mang một mùi ẩm mốc rất riêng của đất bùn trộn lẫn với rơm rạ mục. Mỗi khi trời đổ mưa dầm vào cuối thu, con ngõ hẹp lát đá xanh sứt mẻ lại trở nên trơn trượt, nước mưa đọng thành từng vũng đục ngầu phản chiếu những mái ngói rêu phong xô lệch.",
    "Trần Bình An sống ở căn nhà cuối ngõ, nơi vách tường đất đã bong tróc từng mảng lớn để lộ ra cốt tre gầy guộc bên trong. Cậu năm nay mười bốn tuổi, vóc dáng nhỏ thó hơn so với đám bạn đồng trang lứa, trên người lúc nào cũng mặc bộ áo vải thô vá chằng vá đụp nhưng luôn được giặt giũ sạch sẽ đến mức bạc phếch.",
    "Cha mẹ mất sớm vì bệnh tật và cái nghèo đeo bám, để lại cho cậu không phải gia tài bạc nén mà chỉ là căn nhà dột nát cùng lời dặn dò giản dị của người cha trước lúc lâm chung: làm người ở đời, dù nghèo đến đâu cũng phải giữ cho lòng ngay thẳng, đừng thấy lợi nhỏ mà quên mất đạo lý làm người.",
    "Sáng nào cũng vậy, khi sương mù còn giăng kín mặt sông Thiết Tỏa ở phía ngoài trấn, Trần Bình An đã thức dậy, buộc chặt đôi giày cỏ tự đan vào chân rồi vác chiếc giỏ tre cũ kỹ đi lên núi nhặt củi, hoặc xuống bến đò phụ giúp đám phu khuân vác kiếm vài đồng tiền lẻ. Cậu làm việc rất cẩn thận, chưa bao giờ ăn bớt công sức của ai, cũng chẳng bao giờ mở miệng than vãn một lời.",
    "Hôm nay là phiên chợ rằm, người qua lại trên con phố chính đông đúc hơn hẳn ngày thường. Dưới mái hiên của lò gốm nhà họ Diêu, khói từ ống khói cao ngất vẫn cuồn cuộn bay lên nền trời xám nhạt. Trần Bình An đặt gánh củi khô vừa gánh từ bìa rừng về xuống sân lò gốm, cẩn thận xếp thành từng hàng ngay ngắn rồi mới đi đến bên bàn gỗ nhận ba đồng tiền đồng từ tay lão quản sự.",
    "“Tiểu Bình An này, dạo này trong trấn có nhiều người lạ mặt từ phương xa tới lắm đấy,” lão quản sự vừa đếm tiền vừa hạ thấp giọng nhắc nhở. “Nghe nói ba mươi sáu năm một lần, cơ duyên của Ly Châu Động Thiên sắp mở ra rồi. Đám công tử tiểu thư mặc gấm vóc lụa là kia toàn là người có lai lịch kinh thiên động địa, ngươi đi đường nhớ nhìn trước ngó sau, đừng dại dột đụng chạm vào bọn họ kẻo mang họa vào thân.”",
    "Trần Bình An gật đầu vâng dạ, cất kỹ ba đồng tiền vào chiếc túi vải nhỏ khâu bên trong vạt áo. Cậu biết rõ thân phận của mình. Trong mắt những vị tiên nhân ngự kiếm bay trên chín tầng mây hay đám quyền quý đến từ các vương triều lớn bên ngoài, một đứa trẻ nghèo hèn ở ngõ Nê Bình như cậu chẳng khác nào hạt bụi bên vệ đường.",
    "Trên đường quay về ngõ, cậu ghé qua sạp hàng của bà lão bán bánh hấp ở đầu chợ, mua hai chiếc bánh ngô còn nóng hổi. Một chiếc cậu bỏ vào bụng cho đỡ đói, chiếc còn lại gói cẩn thận trong lá sen, định bụng mang về chia cho Tống Tập Tân — gã thiếu niên kỳ quặc sống ở căn nhà đối diện với mình, người suốt ngày thích đọc sách thánh hiền nhưng lại thường xuyên bị đói meo vì lười lao động.",
    "Khi bước ngang qua cây cầu đá vòm bắc qua con lạch nhỏ, Trần Bình An tình cờ nhìn thấy một thiếu nữ mặc váy trắng đứng tựa lan can, ánh mắt đang mải mê ngắm nhìn đàn cá chép đỏ bơi lội dưới làn nước trong vắt. Gió thu thổi nhẹ làm dải lụa buộc tóc của nàng khẽ bay lên, dáng vẻ thanh cao thoát tục tựa như bước ra từ bức tranh thủy mặc. Trần Bình An vội vàng cúi đầu bước nhanh qua phía bên kia cầu, không dám nhìn thẳng, sợ đôi giày cỏ lấm bùn của mình làm vấy bẩn khoảng không yên tĩnh ấy.",
    "Cậu không hề hay biết rằng, ngay khoảnh khắc cậu bước qua cây cầu đá, một giọt sương mai từ trên mái hiên cổ tự phía xa khẽ rơi xuống, vỡ tan trong gió, mang theo một sợi nhân quả mong manh vừa lặng lẽ quấn lấy vận mệnh của cậu thiếu niên nghèo."
  ]),
  createChapter("kiem-lai", 2, "Chương 2: Đôi giày cỏ và đạo lý trong lòng", [
    "Chiều muộn, ánh nắng nhạt màu đổ dài trên những bức tường đất nứt nẻ của ngõ Nê Bình. Trần Bình An ngồi trên chiếc ghế đẩu thấp trước hiên nhà, tỉ mỉ dùng những sợi rơm vàng óng đã phơi khô kỹ lưỡng để đan một đôi giày cỏ mới.",
    "Đôi tay cậu tuy còn nhỏ nhưng các đốt ngón tay đã thô ráp và đầy vết sẹo nhỏ do dao rựa và gai rừng cứa phải. Từng nút thắt, từng đường bện đều được cậu siết chặt đều tăm tắp, nhìn vào vừa chắc chắn lại vừa ngay ngắn gọn gàng. Với cậu, đan giày cỏ không chỉ là cách tiết kiệm tiền bạc, mà còn là khoảng thời gian hiếm hoi trong ngày tâm trí được hoàn toàn tĩnh lặng.",
    "Cách đó không xa, cánh cửa gỗ mục nát nhà Tống Tập Tân khẽ kêu cọt kẹt mở ra. Thiếu niên họ Tống bước ra sân, trên tay vẫn cầm quyển sách cũ sờn gáy, miệng lẩm bẩm mấy câu kinh nghĩa khó hiểu. Nhìn thấy Trần Bình An đang chăm chú bên đống rơm, hắn khẽ cười khẩy một tiếng rồi bước sang ngồi xổm bên cạnh.",
    "“Trần Bình An, ngươi nói xem, người ta đọc sách thánh hiền là để minh tâm kiến tính, sau này làm quan lớn giúp đời. Còn ngươi ngày nào cũng cặm cụi đan giày cỏ, gánh củi kiếm từng đồng xu lẻ, chẳng lẽ cả đời chỉ muốn chôn chân ở cái trấn nhỏ rách nát này hay sao?”",
    "Trần Bình An không ngẩng đầu lên, vẫn điềm tĩnh luồn sợi rơm qua khe đan, giọng nói chậm rãi mà chắc nịch: “Ta không biết đọc nhiều chữ như ngươi, cũng chẳng dám mơ làm quan lớn. Nhưng ta biết, nếu hôm nay không đan xong đôi giày này, ngày mai lên núi chặt củi chân sẽ bị đá nhọn cứa chảy máu. Chân đau thì không gánh được củi, không gánh được củi thì lấy đâu ra gạo mà nấu cơm.”",
    "Tống Tập Tân khựng lại một chút, ánh mắt phức tạp nhìn cậu bạn hàng xóm. Hắn vốn không phải kẻ tầm thường, nhưng sống chung với Trần Bình An suốt mấy năm qua, đôi lúc ngay cả hắn cũng phải kinh ngạc trước sự kiên định lạ lùng ẩn sau vẻ ngoài chất phác ấy. Cậu thiếu niên này giống như một hòn đá cuội nằm dưới đáy suối lạnh, mặc cho dòng nước xiết gột rửa năm này qua tháng khác, góc cạnh có thể bị mài mòn nhưng cốt lõi bên trong lại càng lúc càng trở nên cứng cỏi.",
    "“Này, bánh ngô của ngươi,” Trần Bình An rút chiếc bánh bọc lá sen đặt lên bậc thềm, rồi tiếp tục công việc của mình. “Hôm nay bán củi dư được hai đồng, ta mua thêm cho ngươi đấy. Đừng có nhịn đói rồi lại đi trộm táo nhà lão Trương nữa, bị đánh gãy chân thì ta không khiêng nổi ngươi về đâu.”",
    "Tống Tập Tân không khách sáo, cầm lấy chiếc bánh cắn một miếng thật to, vừa nhai vừa lầm bầm: “Biết rồi, lắm lời. À phải rồi, chiều nay ở đầu phố có một lão đạo sĩ râu dài mặc áo xanh rách rưới bày sạp bói toán, cứ nhìn chằm chằm vào hướng ngõ Nê Bình chúng ta. Nếu ngươi có đi ngang qua thì tránh xa lão ta ra một chút, nhìn ánh mắt lão ta cứ gian gian thế nào ấy.”",
    "Trần Bình An khẽ gật đầu ghi nhớ. Cậu hoàn thành nốt mũi đan cuối cùng, cầm đôi giày cỏ mới tinh giơ lên trước ánh hoàng hôn để kiểm tra kỹ lưỡng một lượt rồi mới đặt gọn vào góc nhà.",
    "Đêm xuống, gió thu thổi xào xạc qua rặng tre sau vườn. Trần Bình An thắp một ngọn đèn dầu nhỏ bằng hạt đậu, lấy ra một mảnh giấy cũ và mẩu than củi, bắt đầu tập viết lại những chữ cái ít ỏi mà cậu học lỏm được từ thầy đồ ở đầu trấn. Từng nét chữ còn nguệch ngoạc, thô kệch, nhưng cậu viết từng nét một vô cùng nắn nót, không hề qua loa. Ngoài kia, ánh trăng lưỡi liềm treo lơ lửng trên đỉnh núi xa xăm, tỏa xuống trần gian thứ ánh sáng lạnh lẽo mà thanh khiết."
  ]),
  createChapter("kiem-lai", 3, "Chương 3: Ngọn gió từ phương xa thổi tới", [
    "Sáng hôm sau, bầu trời trên trấn nhỏ bỗng nhiên trở nên quang đãng lạ thường, từng tầng mây trắng dạt hết về phía chân trời để lộ ra khoảng không xanh ngắt như ngọc bích. Thế nhưng không khí trong trấn lại mang theo một sự căng thẳng ngầm khó tả, giống như mặt hồ phẳng lặng trước cơn giông lớn.",
    "Trần Bình An vẫn giữ nguyên thói quen cũ, rời nhà từ lúc tinh mơ để vào núi. Hôm nay cậu không đi sâu vào rừng thông phía tây mà men theo con đường mòn dẫn lên đỉnh núi Ngọa Ngưu, nơi có một ngôi miếu đổ nát bị bỏ hoang từ nhiều năm trước. Theo lời các bậc cao niên kể lại, ngôi miếu ấy từng thờ một vị sơn thần cổ xưa, nhưng lâu dần hương khói tàn lụi, tượng thần cũng nứt vỡ thành nhiều mảnh.",
    "Vừa đặt chân lên bậc đá phủ đầy rêu xanh trước cửa miếu, Trần Bình An bỗng nghe thấy tiếng bước chân nhẹ nhàng vang lên từ phía sau. Cậu giật mình quay lại, bắt gặp một lão nhân mặc áo bào xanh sờn cũ, tay cầm một nhành trúc xanh tươi đang đứng mỉm cười nhìn mình. Chính là lão đạo sĩ mà Tống Tập Tân đã nhắc đến tối qua.",
    "“Tiểu tử, sáng sớm tinh mơ đã trèo núi cao như vậy, không sợ gặp phải rắn rết thú dữ hay sao?” lão đạo sĩ cất giọng ôn hòa, đôi mắt sâu thẳm dường như có thể nhìn thấu mọi suy nghĩ trong lòng người đối diện.",
    "Trần Bình An lùi lại nửa bước theo bản năng, hai tay nắm chặt quai giỏ tre, lễ phép đáp: “Thưa tiền bối, người nghèo đi làm sớm là chuyện bình thường, nếu sợ thú dữ thì đã chẳng có cơm ăn.”",
    "Lão đạo sĩ bật cười sảng khoái, khẽ gật đầu tán thưởng: “Câu nói hay lắm. Không oán trời, không trách người, chỉ làm tốt việc trong tầm tay mình. Nhưng tiểu tử này, ngươi có biết vì sao bầu trời hôm nay lại xanh đến thế không? Bởi vì có những cơn gió lớn từ ngoài vạn dặm đang thổi tới Ly Châu Động Thiên này. Một khi gió nổi lên, cỏ dại ven đường cũng khó lòng đứng yên, huống chi là người sống trong trấn.”",
    "Trần Bình An im lặng lắng nghe, tuy không hiểu hết ý nghĩa sâu xa trong lời nói của lão đạo sĩ, nhưng cậu vẫn cảm nhận được một sức nặng vô hình đè lên lồng ngực. Cậu nhìn xuống đôi giày cỏ dưới chân mình, rồi lại ngẩng đầu nhìn về phía trấn nhỏ đang ẩn hiện dưới làn khói bếp buổi sáng.",
    "“Gió có lớn đến đâu, người đi bộ vẫn phải bước từng bước một, đúng không ạ?” cậu thiếu niên khẽ hỏi lại.",
    "Ánh mắt lão đạo sĩ thoáng hiện vẻ kinh ngạc, sau đó hóa thành nụ cười đầy thâm ý. Ông vung nhẹ nhành trúc trong tay, một làn gió mát lành thoảng qua làm lá khô trên sân miếu bay lả tả. “Đúng vậy, từng bước một. Chậm mà chắc, còn hơn là vội vã chạy nhanh để rồi vấp ngã không gượng dậy nổi. Nhớ lấy câu nói hôm nay của chính ngươi đấy, Trần Bình An.”",
    "Nói dứt lời, thân hình lão đạo sĩ mờ dần rồi biến mất sau làn sương mỏng trên sườn núi, chỉ để lại một chiếc lá trúc xanh biếc rơi nhẹ xuống trước mũi giày của cậu thiếu niên. Trần Bình An ngẩn người đứng nhìn hồi lâu, rồi cẩn thận nhặt chiếc lá trúc ấy kẹp vào túi áo trước ngực.",
    "Từ ngày hôm đó, dường như có một hạt giống vô hình đã lặng lẽ nảy mầm trong lòng cậu. Dù con đường phía trước có mịt mù sương khói, dù thiên hạ rộng lớn kia đầy rẫy những kiếm khí tung hoành và mưu toan sâu hiểm, cậu thiếu niên ngõ Nê Bình vẫn sẽ cứ mang theo đôi giày cỏ bình dị của mình, từng bước từng bước vững chãi tiến về phía trước."
  ]),
];

const DAO_QUY_DI_TIEN_CHAPTERS: Chapter[] = [
  createChapter("dao-quy-di-tien", 1, "Chương 1: Tiếng chuông đồng trong sương đỏ", [
    "Lý Hỏa Vượng mở mắt ra trong tiếng leng keng chói tai của những chiếc chuông đồng nhỏ treo dưới mái hiên gỗ mục. Mùi hương khói rẻ tiền pha lẫn với mùi máu tanh nồng nặc xộc thẳng vào khoang mũi khiến dạ dày hắn quặn thắt lại từng cơn.",
    "Đầu hắn đau như búa bổ. Xung quanh không phải là căn phòng bệnh sơn trắng toát với mùi thuốc sát trùng quen thuộc, cũng chẳng thấy bóng dáng của bác sĩ tâm lý hay cô y tá luôn nhắc hắn uống thuốc đúng giờ. Trước mắt hắn lúc này là một căn phòng đá tối om, ẩm ướt, trên bức tường loang lổ vết rêu đen treo lủng lẳng những lá bùa giấy vàng vẽ chu sa đỏ chót nhìn như những dòng máu khô.",
    "“Tỉnh rồi à, tiểu sư đệ?”",
    "Một giọng nói khàn đặc, rít qua kẽ răng vang lên từ góc tối. Lý Hỏa Vượng vội vàng nghiêng đầu nhìn sang. Dưới ánh đèn dầu leo lắt màu xanh lục, một đạo sĩ mặc đạo bào rách rưới đang ngồi xổm bên chiếc vạc đồng lớn, đôi mắt trắng dã không có tròng đen đang chằm chằm nhìn hắn đầy thích thú.",
    "“Đây là đâu? Thanh Phong Quan sao? Không đúng... rõ ràng lúc nãy mình vẫn đang nằm trên giường bệnh ở bệnh viện số ba mà!” Lý Hỏa Vượng rên lên một tiếng, cố gắng giãy giụa ngồi dậy, nhưng phát hiện hai cổ tay và cổ chân mình đều đang bị trói chặt bằng những sợi dây thừng bện từ tóc người lạnh toát.",
    "Trong đầu hắn, hai mảng ký ức hoàn toàn trái ngược đang điên cuồng va chạm vào nhau như hai con sóng dữ. Một bên là thế giới hiện đại với đèn neon, xe cộ tấp nập, tiếng mẹ hắn khóc nức nở bên ngoài cửa kính phòng điều trị đặc biệt; bên kia lại là thế giới cổ đại quỷ dị này — nơi bầu trời luôn phủ một tầng mây đỏ quạch như máu, nơi sư phụ Đan Dương Tử suốt ngày luyện đan bằng những nguyên liệu rợn tóc gáy.",
    "Cái nào mới là thật? Cái nào mới là ảo giác do căn bệnh tâm thần phân liệt của hắn tạo ra?",
    "“Lại phát bệnh rồi đấy à?” gã đạo sĩ mặt rỗ bên cạnh vạc đồng cười khùng khục, đứng dậy cầm lấy một chiếc bát sành sứt mẻ chứa thứ chất lỏng đen sì bốc mùi hôi thối tiến lại gần. “Sư phụ vừa dặn hôm nay phải cho ngươi uống thêm một bát an thần tán, kẻo lại lảm nhảm mấy thứ chuyện điên rồ về tòa nhà cao tầng với xe sắt biết chạy. Mau há miệng ra!”",
    "“Cút ra! Đừng lại gần ta!” Lý Hỏa Vượng gào lên khản cổ, toàn thân gồng cứng chống cự. Nhưng cơ thể gầy gò ốm yếu này căn bản không có chút sức lực nào. Ngay khoảnh khắc gã đạo sĩ bóp chặt lấy hàm dưới của hắn định đổ thứ nước đen ngòm kia vào miệng, tiếng chuông đồng ngoài hiên bỗng nhiên rung lên dữ dội không có gió.",
    "Keng... keng... keng!",
    "Âm thanh thanh thúy mà quỷ dị ấy như xuyên thẳng vào đại não Lý Hỏa Vượng. Trong một khoảnh khắc chớp nhoáng, hình ảnh căn phòng đá tối tăm trước mắt bỗng chốc nhòe đi, thay vào đó là ánh đèn huỳnh quang trắng xóa và giọng nói dịu dàng của bác sĩ Vương: “Lý Hỏa Vượng, thả lỏng nào, mọi thứ em thấy chỉ là ảo giác thôi, em đang rất an toàn...”",
    "Thế nhưng chỉ nửa giây sau, cơn đau rát bỏng nơi cổ họng lại kéo hắn giật ngược trở về với mùi máu tanh nồng của Thanh Phong Quan. Lý Hỏa Vượng trợn tròn mắt, mồ hôi lạnh túa ra ướt đẫm lưng áo. Hắn hiểu ra một sự thật kinh hoàng: nếu muốn sống sót thoát khỏi nơi quỷ quái này, hoặc muốn tìm ra chân tướng thực sự của hai thế giới, hắn tuyệt đối không thể chờ đợi sự cứu rỗi từ bất kỳ ai."
  ]),
  createChapter("dao-quy-di-tien", 2, "Chương 2: Lò luyện đan của Đan Dương Tử", [
    "Ba ngày sau cái đêm kinh hoàng ấy, Lý Hỏa Vượng được tháo dây trói để bắt đầu công việc của một kẻ tạp dịch thấp kém nhất trong Thanh Phong Quan: ngày đêm trông chừng ngọn lửa dưới đáy lò luyện đan của sư phụ Đan Dương Tử.",
    "Hắn học cách giữ im lặng. Hắn không còn gào thét về bệnh viện, về điện thoại di động hay những tòa nhà chọc trời nữa. Bởi vì hắn đã nhìn thấy kết cục của một sư huynh khác từng dám nghi ngờ lời sư phụ — kẻ đó bị ném thẳng vào vạc dầu sôi để làm “dược dẫn” cho mẻ đan mới, tiếng thét thảm thiết kéo dài suốt nửa canh giờ trước khi tắt lịm hoàn toàn.",
    "Trong gian điện chính u ám, lò luyện đan bằng đồng xanh cao hơn hai trượng đang tỏa ra hơi nóng hầm hập. Xung quanh thân lò khắc đầy những phù văn vặn vẹo kỳ quái, nhìn lâu khiến người ta có cảm giác như những đường nét ấy đang tự mình ngọ nguậy bò trườn. Lý Hỏa Vượng ngồi co ro trên chiếc ghế gỗ nhỏ, tay cầm chiếc quạt nan phe phẩy thổi than, nhưng ánh mắt vẫn lén lút quan sát từng ngóc ngách trong điện.",
    "Ngồi trên bồ đoàn chính giữa là Đan Dương Tử. Lão đạo sĩ mặc chiếc áo bào đỏ thẫm đã sờn cũ, mái tóc bạc trắng xõa tung che gần hết khuôn mặt nhăn nheo. Lão nhắm nghiền mắt, tay lần tràng hạt làm từ xương trắng, miệng lẩm bẩm những câu chú ngữ nghe chẳng khác nào tiếng côn trùng rít trong đêm tối.",
    "“Hỏa Vượng,” Đan Dương Tử đột nhiên mở mắt, không hề báo trước. Con ngươi màu vàng đục của lão dán chặt vào thiếu niên bên bếp lò. “Ngọn lửa hơi yếu rồi đấy. Hôm nay là ngày tốt, thêm ba thanh củi tùng nữa đi, tối nay vi sư sẽ khai lò lấy đan.”",
    "“Vâng, sư phụ,” Lý Hỏa Vượng cúi gằm mặt, cung kính đáp lời, trong lòng lại lạnh toát. Hắn biết mỗi lần khai lò lấy đan, Đan Dương Tử đều cần thử nghiệm dược tính trên một người sống. Và trong số vài tên đệ tử gầy yếu còn sót lại ở Thanh Phong Quan, hắn chính là kẻ dễ bị lôi ra làm vật thí nghiệm nhất.",
    "Bàn tay hắn khẽ siết chặt thanh củi khô, đầu óc xoay chuyển điên cuồng. Nếu tối nay thực sự bị ép nuốt thứ đan dược quái dị kia, liệu hắn sẽ chết thảm ngay tại chỗ, hay sẽ bị biến thành một con quái vật không ra người không ra quỷ như mấy tên sư huynh đứng canh ngoài cổng?",
    "Đúng lúc đó, một cơn chóng mặt dữ dội lại ập đến. Trước mắt Lý Hỏa Vượng, bức tường đá của đạo quan bỗng rạn nứt như mặt gương vỡ, để lộ ra hình ảnh cô bạn học Dương Na đang đứng bên ngoài phòng bệnh cầm bó hoa hướng dương, đôi mắt đỏ hoe nhìn hắn đầy lo lắng. Nhưng rồi tiếng lửa nổ lép bép trong lò đồng lại lập tức xé tan ảo ảnh ấy.",
    "Lý Hỏa Vượng cắn mạnh vào đầu lưỡi mình. Vị máu tanh mặn chát tràn ra trong miệng giúp đầu óc hắn tỉnh táo trở lại ngay lập tức. Không được phép gục ngã! Dù thế giới này là thật hay chỉ là cơn ác mộng điên loạn trong tâm trí, hắn vẫn phải nắm lấy cơ hội sống sót duy nhất trong đêm nay. Khi Đan Dương Tử khai lò và mất tập trung nhất, đó chính là lúc hắn phải hành động."
  ]),
  createChapter("dao-quy-di-tien", 3, "Chương 3: Đêm khai lò và ranh giới điên cuồng", [
    "Nửa đêm, bầu trời bên ngoài Thanh Phong Quan tối đen như mực, chỉ có vầng trăng khuyết mang sắc đỏ quái dị treo lơ lửng trên ngọn cây khô héo. Từng đợt gió lạnh thổi qua khe cửa gỗ phát ra tiếng rít ghê rợn.",
    "Trong điện chính, ngọn lửa dưới lò luyện đan bỗng nhiên chuyển từ màu đỏ cam sang màu xanh lục ma mị. Một mùi hương kỳ lạ, vừa thơm ngát như hoa quỳnh nở muộn lại vừa tanh nồng mùi bùn lầy, từ trong khe nắp lò bắt đầu tràn ra khắp căn phòng.",
    "“Thời khắc đã đến!” Đan Dương Tử đứng bật dậy, khuôn mặt già nua lộ rõ vẻ cuồng nhiệt điên dại. Lão vung tay áo bào, phất trần quét mạnh một cái đánh bật chiếc nắp đồng nặng hàng trăm cân sang một bên. Một luồng khí nóng rực kèm theo ánh sáng chói lòa lập tức bùng lên tận nóc điện.",
    "Hai tên đạo sĩ mặt rỗ đứng hai bên vội vàng quỳ sụp xuống, run rẩy dập đầu lạy tạ. Duy chỉ có Lý Hỏa Vượng, nhân lúc khói bụi mù mịt và sự chú ý của tất cả mọi người đang dồn cả vào miệng lò đồng, lặng lẽ lùi sát về phía giá vũ khí cũ kỹ đặt ở góc tường.",
    "Đan Dương Tử thò đôi tay gầy guộc như cành củi khô vào trong làn khói xanh, gắp ra một viên đan dược tròn xoe bằng đầu ngón tay cái, bề mặt lấp lánh những vân máu đỏ rực. Lão quay phắt người lại, ánh mắt điên cuồng quét qua đám đệ tử: “Lý Hỏa Vượng, lại đây! Vi sư ban cho ngươi cơ duyên thành tiên đắc đạo!”",
    "“Đa tạ sư phụ thành toàn!” Lý Hỏa Vượng cất giọng vang dội, bước nhanh về phía trước. Nhưng bàn tay giấu sau lưng hắn đã nắm chặt một thanh đoản đao rỉ sét nhặt được từ góc tối. Khi chỉ còn cách Đan Dương Tử đúng ba bước chân, hắn đột ngột lao vút tới như một con thú bị dồn vào đường cùng, dồn toàn bộ sức lực đâm thẳng mũi đao về phía cổ họng lão đạo sĩ.",
    "Đan Dương Tử hoàn toàn không ngờ một kẻ tạp dịch yếu ớt bình thường lại dám ra tay phản kháng. Tiếng phập vang lên khô khốc. Máu tươi nóng hổi bắn tung tóe lên mặt Lý Hỏa Vượng. Nhưng thứ khiến hắn rùng mình kinh hãi là Đan Dương Tử dù bị đâm xuyên cổ vẫn không hề ngã xuống ngay, trái lại, lão còn nở một nụ cười quái dị đến rợn người.",
    "“Tốt... tốt lắm... tâm ma đủ nặng, sát khí đủ dày... ngươi mới thực sự là dược dẫn hoàn hảo nhất...”",
    "Lý Hỏa Vượng không dám nán lại thêm một giây nào nữa. Hắn rút phắt con dao ra, xoay người tung cước đạp văng tên đạo sĩ mặt rỗ đang lao tới cản đường, rồi chạy thục mạng về phía cánh cổng gỗ lớn của Thanh Phong Quan. Phía sau lưng hắn, tiếng gào thét điên loạn của Đan Dương Tử và tiếng chuông đồng rung lên dồn dập hòa quyện vào nhau thành một bản giao hưởng của địa ngục.",
    "Đẩy tung cánh cổng nặng nề, Lý Hỏa Vượng lao ra ngoài màn đêm lạnh giá. Dưới ánh trăng đỏ rực, con đường núi gập ghềnh trải dài về phía vực sâu tối thẳm. Hắn vừa chạy vừa thở dốc, máu trên mặt hòa lẫn với mồ hôi lạnh, nhưng trong đôi mắt đen láy kia lại bùng lên một ngọn lửa bướng bỉnh chưa từng có. Dù phía trước là vực thẳm hay là một thế giới điên rồ hơn nữa, Lý Hỏa Vượng cũng sẽ tự tay xé toạc nó để tìm đường trở về."
  ]),
];

// ---------------------------------------------------------------------------
// Exported Seed Data
// ---------------------------------------------------------------------------

export const SEED_NOVELS: Novel[] = [
  {
    id: "muc-than-ky",
    title: "Mục Thần Ký",
    author: "Trạch Trư",
    genres: ["Huyền Huyễn", "Đông Phương"],
    description:
      "Trời tối ở Đại Khư, tuyệt đối đừng bước chân ra ngoài! Thiếu niên Tần Mục lớn lên giữa Tàn Lão Thôn cùng chín vị trưởng bối kỳ bí, từng bước mở ra con đường nghịch thiên từ thân xác Phàm Thể bình thường nhất.",
    coverUrl: MUC_THAN_KY_COVER,
    coverAccent: "#D97706",
    status: "completed",
    chapterCount: MUC_THAN_KY_CHAPTERS.length,
    isSeeded: true,
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
  },
  {
    id: "kiem-lai",
    title: "Kiếm Lai",
    author: "Phong Hỏa Hí Chư Hầu",
    genres: ["Tiên Hiệp", "Kiếm Hiệp"],
    description:
      "Thế giới rộng lớn, muôn vàn kỳ trân dị bảo, nhưng ở ngõ Nê Bình thuộc Ly Châu Động Thiên chỉ có thiếu niên nghèo Trần Bình An ngày ngày đan giày cỏ, giữ lấy một tấc tâm ngay thẳng giữa cơn gió lớn của thiên hạ.",
    coverUrl: KIEM_LAI_COVER,
    coverAccent: "#0EA5E9",
    status: "ongoing",
    chapterCount: KIEM_LAI_CHAPTERS.length,
    isSeeded: true,
    createdAt: SEED_TIMESTAMP - 1000,
    updatedAt: SEED_TIMESTAMP - 1000,
  },
  {
    id: "dao-quy-di-tien",
    title: "Đạo Quỷ Dị Tiên",
    author: "Hồ Vĩ Bút",
    genres: ["Kỳ Ảo", "Khắc Hệ", "Huyền Nghi"],
    description:
      "Giữa căn phòng bệnh trắng toát của thế giới hiện đại và Thanh Phong Quan ngập tràn sương đỏ máu tanh, Lý Hỏa Vượng phải tự hỏi đâu mới là thực tại, đâu mới là cơn ác mộng điên cuồng của chính mình.",
    coverUrl: DAO_QUY_DI_TIEN_COVER,
    coverAccent: "#DC2626",
    status: "completed",
    chapterCount: DAO_QUY_DI_TIEN_CHAPTERS.length,
    isSeeded: true,
    createdAt: SEED_TIMESTAMP - 2000,
    updatedAt: SEED_TIMESTAMP - 2000,
  },
];

export const SEED_CHAPTERS: Chapter[] = [
  ...MUC_THAN_KY_CHAPTERS,
  ...KIEM_LAI_CHAPTERS,
  ...DAO_QUY_DI_TIEN_CHAPTERS,
];
