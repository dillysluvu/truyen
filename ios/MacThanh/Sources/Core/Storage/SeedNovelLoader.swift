import Foundation

public enum SeedNovelLoader {
    private static let seedTimestamp: Int64 = 1_765_300_000_000

    public static func ensureSeeded(into store: LibraryStoring) async throws {
        let existing = try await store.fetchNovels()
        guard existing.isEmpty else { return }

        for entry in bundledEntries {
            try await store.upsertNovel(entry.novel)
            try await store.upsertChapters(entry.chapters)
        }
    }

    private struct SeedEntry {
        let novel: NovelDTO
        let chapters: [ChapterDTO]
    }

    private static var bundledEntries: [SeedEntry] {
        let mucThanKyChapters = [
            makeChapter(
                novelId: "muc-than-ky",
                index: 1,
                title: "Chương 1: Trời tối đừng ra ngoài",
                paragraphs: [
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
                ]
            ),
            makeChapter(
                novelId: "muc-than-ky",
                index: 2,
                title: "Chương 2: Tàn Lão Thôn và chín vị sư phụ",
                paragraphs: [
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
                ]
            ),
        ]

        let kiemLaiChapters = [
            makeChapter(
                novelId: "kiem-lai",
                index: 1,
                title: "Chương 1: Thiếu niên ngõ Nê Bình",
                paragraphs: [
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
                ]
            ),
        ]

        return [
            SeedEntry(
                novel: NovelDTO(
                    id: "muc-than-ky",
                    title: "Mục Thần Ký",
                    author: "Trạch Trư",
                    genres: ["Huyền Huyễn", "Đông Phương"],
                    description: "Trời tối ở Đại Khư, tuyệt đối đừng bước chân ra ngoài! Thiếu niên Tần Mục lớn lên giữa Tàn Lão Thôn cùng chín vị trưởng bối kỳ bí, từng bước mở ra con đường nghịch thiên từ thân xác Phàm Thể bình thường nhất.",
                    coverUrl: "",
                    coverAccent: "#D97706",
                    status: .completed,
                    chapterCount: mucThanKyChapters.count,
                    isSeeded: true,
                    createdAt: seedTimestamp,
                    updatedAt: seedTimestamp
                ),
                chapters: mucThanKyChapters
            ),
            SeedEntry(
                novel: NovelDTO(
                    id: "kiem-lai",
                    title: "Kiếm Lai",
                    author: "Phong Hỏa Hí Chư Hầu",
                    genres: ["Tiên Hiệp", "Kiếm Hiệp"],
                    description: "Thế giới rộng lớn, muôn vàn kỳ trân dị bảo, nhưng ở ngõ Nê Bình thuộc Ly Châu Động Thiên chỉ có thiếu niên nghèo Trần Bình An ngày ngày đan giày cỏ, giữ lấy một tấc tâm ngay thẳng giữa cơn gió lớn của thiên hạ.",
                    coverUrl: "",
                    coverAccent: "#0EA5E9",
                    status: .ongoing,
                    chapterCount: kiemLaiChapters.count,
                    isSeeded: true,
                    createdAt: seedTimestamp - 1_000,
                    updatedAt: seedTimestamp - 1_000
                ),
                chapters: kiemLaiChapters
            ),
        ]
    }

    private static func makeChapter(
        novelId: String,
        index: Int,
        title: String,
        paragraphs: [String]
    ) -> ChapterDTO {
        let wordCount = paragraphs.reduce(0) { sum, paragraph in
            sum + paragraph.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).count
        }
        return ChapterDTO(
            id: "\(novelId)::\(index)",
            novelId: novelId,
            index: index,
            title: title,
            paragraphs: paragraphs,
            wordCount: wordCount,
            createdAt: seedTimestamp,
            updatedAt: seedTimestamp
        )
    }
}
