# Mimari Karar Kayıtları (ADR)

Süreç ve durum tanımları: [dokümantasyon kuralları §3](../dokumantasyon-kurallari.md). Yeni ADR için [şablonu](_sablon.md) kopyalayın.

**YK onayı** sütunu, kararın kişisel veri, yetki, imza, maliyet veya organizasyonu etkilediğini ve bu nedenle Yönetim Kurulu kabulü gerektirdiğini gösterir.

| No | Başlık | Durum | YK onayı | İlgili WP |
|---|---|---|---|---|
| [0001](0001-mimari-kararlarin-adr-ile-kaydi.md) | Mimari kararlar ADR ile kaydedilir | Önerildi | — | Tümü |
| [0002](0002-hub-uygulama-yigini.md) | Hub: TypeScript monorepo, React + Vite SPA, Firebase Hosting | Önerildi | — | WP-02 |
| [0003](0003-hub-veri-deposu-firestore.md) | Hub operasyon verisi Firestore'da; üye profili RTDB'de kalır | Kısmen yerini aldı (0018) | ✓ | WP-04, WP-11 |
| [0004](0004-guvenilir-backend-cloud-functions.md) | Güvenilir backend: Cloud Functions ve Blaze planı | Yerini Aldı (0017) | ✓ | Tümü |
| [0005](0005-rbac-modeli.md) | Kapsamlı, dönem bazlı RBAC modeli | Kısmen yerini aldı (0019) | ✓ | WP-11 |
| [0006](0006-yetki-uygulama-noktalari.md) | Yetki kontrolü: Functions esas, Security Rules derinlemesine savunma, custom claims yok | Yerini Aldı (0017) | — | WP-11 |
| [0007](0007-donem-bazli-rol-atamalari.md) | Rol atamaları döneme bağlı ve sürelidir | Önerildi | ✓ | WP-10, WP-11 |
| [0008](0008-kritik-atamalarda-dort-goz.md) | Kritik rol atamalarında dört göz ilkesi | Önerildi | ✓ | WP-11 |
| [0009](0009-degistirilemez-denetim-kaydi.md) | Değiştirilemez denetim kaydı | Önerildi | ✓ | WP-11 |
| [0010](0010-teknik-erisim-ve-acil-erisim.md) | TechOps teknik erişimi iş verisini kapsamaz; acil erişim süreci | Önerildi | ✓ | WP-11 |
| [0011](0011-dilekce-sablonlari-kod-olarak.md) | Dilekçe şablonları depoda sürümlü JSON olarak tutulur | Yerini Aldı (0020) | — | WP-12 |
| [0012](0012-rol-bazli-elektronik-onay.md) | Rol bazlı sistem içi elektronik onay (5070 e-imzası değildir) | Önerildi | ✓ | WP-12 |
| [0013](0013-dilekce-onay-akisi.md) | Dilekçe onay akışı: sıralı adımlar, ikame, koşullu adım | Önerildi | ✓ | WP-12 |
| [0014](0014-evrak-numaralandirma.md) | Evrak numarası gönderimde, sunucuda, seri bazlı atanır | Önerildi | ✓ | WP-12 |
| [0015](0015-pdf-uretimi-ve-dogrulama.md) | PDF sunucuda üretilir, QR ile doğrulanır | Yerini Aldı (0021) | — | WP-12 |
| [0016](0016-heptacert-aktarimi.md) | HeptaCert aktarımı: önce CSV, backend hazır olunca API | Önerildi | — | WP-06 |
| [0017](0017-ucretsiz-spark-plani-kurallar-tek-guvenilir-katman.md) | Ücretsiz Spark planı; sunucu kodu yok, Security Rules tek güvenilir katman | Kısmen Yerini Aldı (0043, yalnız mail) | ✓ | Tümü |
| [0018](0018-firestore-bolgesi-europe-west1-ve-hub-uyeligi.md) | Firestore bölgesi europe-west1; Hub üyeliği kendi kaydını tutar | Kabul Edildi | ✓ | WP-04, WP-11 |
| [0019](0019-organizasyon-roller-ve-secimler-arayuzden-duzenlenir.md) | Organizasyon, roller, dönemler ve seçimler arayüzden düzenlenir | Kabul Edildi | ✓ | WP-10, WP-11 |
| [0020](0020-dilekce-sablonlari-word-tabanli.md) | Dilekçe şablonları Word (.docx) tabanlıdır; yüklenir veya sistemde oluşturulur | Kabul Edildi | — | WP-12 |
| [0021](0021-belge-ciktisi-tarayicida-docx-ve-dogrulama.md) | Belge çıktısı tarayıcıda (.docx + yazdır/PDF); herkese açık doğrulama kaydı | Kabul Edildi | — | WP-12 |
| [0022](0022-birim-calisma-alanlari-ve-sekreterlik-defteri.md) | Birim çalışma alanları ve Sekreterlik Defteri | Kabul Edildi | ✓ | WP-05, WP-09, WP-10 |
| [0023](0023-dilekce-kategori-katalogu-ve-toplu-word-aktarimi.md) | Dilekçe kategori kataloğu ve toplu Word aktarımı | Kabul Edildi | — | WP-12 |
| [0024](0024-coklu-makam-onayi-ve-nisap.md) | Bir onay adımı birden çok makam ve nisap destekler | Kabul Edildi | ✓ | WP-12 |
| [0025](0025-secim-yasam-dongusu-ve-kesinlesmis-sonuc.md) | Seçimler aşamalı yürütülür ve kesinleşen sonuç kilitlenir | Kabul Edildi | ✓ | WP-10, WP-11 |
| [0026](0026-word-belgesine-qr-dogrulama-damgasi.md) | Üretilen Word belgesine QR doğrulama damgası eklenir | Kabul Edildi | — | WP-12 |
| [0027](0027-harici-firebase-ikincil-oturum.md) | Harici Firebase sistemlerine ikincil kullanıcı oturumuyla bağlanılır | Kabul Edildi | ✓ | WP-01, WP-04, WP-11 |
| [0028](0028-birim-toplantilari-ve-kilitli-tutanak.md) | Her birim yapılandırılmış toplantı tutanağı oluşturur | Kabul Edildi | ✓ | WP-05, WP-09, WP-10 |
| [0029](0029-herkese-acik-tuzuk-arsivi.md) | Tüzük girişsiz, sürümlü ve değiştirilemez yayımlanır | Kabul Edildi | ✓ | WP-01, WP-10 |
| [0030](0030-demirbas-zimmet-ve-hareket-defteri.md) | Fiziksel varlıklar zimmet ve hareket geçmişiyle izlenir | Kabul Edildi | ✓ | WP-01, WP-10 |
| [0031](0031-ayri-kariyer-vitrini-ve-tarihli-birim-basvurulari.md) | Komite başvuruları ayrı kariyer vitrini ve tarihli ilanlarla yürütülür | Kabul Edildi | ✓ | WP-04, WP-11 |
| [0032](0032-kariyer-kvkk-aydinlatma-ve-kimlik-gizliligi.md) | Kariyer başvurularında KVKK aydınlatması zorunludur ve yönetici kimliği adaya açılmaz | Kabul Edildi | ✓ | WP-04, WP-11 |
| [0033](0033-onay-makamlarinin-belge-alanlarini-doldurmasi.md) | Onay makamları kendilerine ayrılan Word alanlarını karar anında doldurur | Kabul Edildi | ✓ | WP-12 |
| [0034](0034-kurul-oylamalari-ve-numarali-karar-defteri.md) | Kurul oylamaları sabit üye listesiyle yürür ve kararlar numaralı deftere işlenir | Kabul Edildi | ✓ | WP-09, WP-10, WP-11 |
| [0035](0035-harici-puan-sisteminde-uyelik-yonetimi.md) | Harici puan sisteminin üyelik durumu Hub'dan yönetilir | Kabul Edildi | ✓ | WP-01, WP-04, WP-11 |
| [0036](0036-onaylanan-etkinliklerin-takvim-gorunumu.md) | Onaylanan etkinlikler canlı takvim görünümüne otomatik yansır | Kabul Edildi | ✓ | WP-06, WP-11 |
| [0037](0037-donemler-arasi-etkinlik-kisitlamalari.md) | Etkinlik kısıtlamaları dönemlerden bağımsız ve denetlenebilir tutulur | Kabul Edildi | ✓ | WP-04, WP-06, WP-11 |
| [0038](0038-oda-rezervasyonu-dilim-belgeleriyle-cakismasiz.md) | Oda rezervasyonu yarım saatlik dilim belgeleriyle çakışmasız tutulur | Kabul Edildi | ✓ | WP-05, WP-11 |
| [0039](0039-site-firebase-yonetim-formlari.md) | Site komiteleri, duyuruları, etkinlikleri ve puan QR kayıtları Hub formlarıyla yönetilir | Yerini Aldı (0040) | ✓ | WP-01, WP-04, WP-11 |
| [0040](0040-hub-site-otomasyonu-ve-actor-dogrulamasi.md) | Hub onayları ve duyuruları siteye aktarılır; puan QR’ını ACTOR doğrular | Kabul Edildi | ✓ | WP-01, WP-04, WP-06, WP-11 |
| [0041](0041-tuzuk-surecleri-ve-yillik-aktiflik.md) | Tüzük dosyaları makam onayları, yıllık aktiflik ve süre takibiyle yürütülür | Kabul Edildi | ✓ | WP-04, WP-09, WP-10, WP-11 |
| [0042](0042-telefona-kurulabilen-web-uygulamasi.md) | Hub telefona kurulabilen web uygulaması olarak sunulur | Kabul Edildi | ✓ | WP-10, WP-11 |
| [0043](0043-github-actions-ve-gmail-ile-e-posta-bildirimleri.md) | Mail mevcut GitHub Actions ve Gmail ile gönderilir; Firebase Spark korunur | Kabul Edildi | ✓ | WP-10, WP-11, WP-12 |
| [0044](0044-github-actions-ile-web-push.md) | Telefon Web Push bildirimleri mevcut GitHub Actions ile gönderilir; izin çağrısı girişte görünür | Kabul Edildi | ✓ | WP-10, WP-11 |
| [0045](0045-actor-puan-onerisini-degistirir-veya-geri-gonderir.md) | ACTOR puan önerisini gerekçeyle değiştirerek doğrular veya komiteye geri gönderir; doğrulanan puan değişmez | Kabul Edildi | ✓ | — |
| [0046](0046-is-odakli-gezinme-ve-kisiye-imza.md) | Günlük işler ve komite alanı sadeleşir; rol kopyaları ayırt edilir, şablonda kişiye imza desteklenir | Kabul Edildi | ✓ | WP-04, WP-05, WP-06, WP-11 |
| [0047](0047-komite-baskani-panelinden-puan-qr.md) | Komite başkanı site panelinden kendi komitesi için puan QR'ı oluşturabilir; Hub QR'ları ACTOR'e ait kalır | Kabul Edildi | ✓ | WP-11 |
| [0048](0048-site-baglantisi-tanisi-ve-vtools-rehberi.md) | Site bağlantısı işlem yetkisini gösterir; kurulum ve bakım ayrılır, vTools hazırlığı adımlarla yürütülür | Kabul Edildi | ✓ | WP-06, WP-11 |
| [0049](0049-toplu-hesap-ekranlari-doneme-gore-okur.md) | Raporlar ve yükümlülük takibi geçmişi döneme göre, açık işleri tarihten bağımsız okur; yalnız sayı gereken yerde sayım sorgusu kullanılır | Kabul Edildi | ✓ | — |

> 2026-09-24: Blaze planı alınamadığı (AS-06) için sunucu gerektiren kararlar ADR-0017…0021 ile güncellendi. "Uygulama notu" taşıyan ADR'ler geçerlidir, ancak uygulama noktaları ADR-0017'ye göre uyarlanmıştır.
