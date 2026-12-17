# Sayfalama ve okuma sınırlama yol haritası

Durum: **Dört fazın tamamı uygulandı.** Faz 1 ve 2 `feat/sayfalama`, Faz 3 ve 4 `feat/donem-okuma` dalında; canlıya alınmadı. Hazırlanma tarihi: 2026-12-16. İncelenen sürüm: `main` (`00dedd7`).

## Neden

Hub, Firebase Spark planında çalışıyor ve bu plan **günde en fazla 50.000 doküman okumaya** izin veriyor. Canlı listeler `apps/hub/src/lib/hooks.ts` içindeki `useCollection()` ile okunuyor. Bu hook, verilen sorgunun bulduğu bütün dokümanları getiriyor; sorguda `limit` yoksa bu, koleksiyonun tamamı demek. Veri dönemler boyunca birikiyor. Bu yüzden her sayfa açılışı tüm tarihçeyi okumaya başlayacak ve kota sessizce dolacak; o noktada uygulama hata vermeden çalışmaz hâle gelir.

## Mevcut durum

`useCollection()` kodda 127 yerde çağrılıyor (graphify çağrı grafiği ve kaynak taraması ile sayıldı):

| Durum | Sayı | Değerlendirme |
|---|---|---|
| `limit` ile sınırlı | 6 | Sorun yok |
| `where` ile filtreli | 66 | Çoğu kişiye ya da birime özel; büyüme yavaş |
| **Koleksiyonun tamamını okuyor** | **55** | Asıl risk |

En ağır iki nokta:

1. **`apps/hub/src/pages/StatutoryPage.tsx:46` – `ObligationPanel`:** 9 koleksiyonun tamamını canlı okuyor: `events`, `assignments`, `meetings`, `projects`, `reports`, `handovers`, `assets`, `members`, `inventory`.
2. **`apps/hub/src/pages/reports/ReportsPage.tsx:44-53`:** 7 koleksiyonun tamamını okuyor: `tasks`, `events`, `petitions`, `contentRequests`, `sponsors`, `budgets`, `members`.

Bu iki sayfa liste göstermiyor, toplu hesaplama yapıyor. Bu yüzden "daha fazla yükle" düğmesi burada çözüm değil; okunan veriyi tarihe veya döneme göre daraltmak gerekiyor.

## Faz 1 – Altyapı (küçük, düşük risk)

> **Durum (2026-12-17): uygulandı, `feat/sayfalama` dalında.**
> - `hooks.ts` içine `usePagedCollection`, `pagedQuery` ve `pageWindow` eklendi.
> - "Daha fazla yükle" mevcut yaklaşımda sonraki sayfayı ayrıca okumuyor, canlı pencereyi büyütüyor (25 → 50 → 75). Böylece listenin başına kayıt eklendiğinde sayfa sınırındaki kayıt kaybolmuyor. Bedeli: her tıklamada pencerenin tamamı yeniden okunuyor.
> - Testler: birim testleri (`pageWindow`, `limit` koruması) ve gerçek kurallarla emülatör testi (`feedback` üzerinde kural filtresi + `limit`).
> - Hook henüz hiçbir sayfada kullanılmıyor. Bu yüzden tarayıcıda denenmedi; tarayıcı denemesi Faz 2'de ilk sayfa bağlandığında yapılacak.
> - İndeks eklenmedi: yeni bir sorgu birleşimi henüz yok. Gereken indeksler Faz 2'de, sayfa bağlanırken eklenecek.

- `hooks.ts` içine yeni bir `usePagedCollection` hook'u eklenir:
  - İlk sayfayı (örneğin 25 kayıt) canlı dinler.
  - "Daha fazla yükle" düğmesi `startAfter` ile sonraki sayfayı getirir.
- Mevcut `useCollection` değişmeden kalır, böylece 127 çağrı noktası etkilenmez.
- Yeni `where` + `orderBy` birleşimleri için gereken indeksler `firebase/firestore.indexes.json` dosyasına eklenir.

## Faz 2 – Liste sayfalarına sayfalama

Kullanıcının göz gezdirdiği listeler:

> **Durum (2026-12-17): `AssignmentsPage`, `MembersPage`, `EventsPage`, `ContentPage`, `AssetsPage`, `ElectionsPage`, `SecretaryLedgerPage`, `EventRestrictionsPage`, `HandoverPage`, `ReportsPage` (arşiv), `HelpPage`, `BoardsPage` ve `ActorPage` bağlandı. Faz 2 tamamlandı.**
>
> `AssignmentsPage`:
> - Dönem/birim/rol/durum filtreleri sunucu sorgusuna taşındı. "Ara…" kutusu yalnız yüklenmiş kayıtlarda arar.
> - "Erişimleri yenile" tüm atamaları yalnız tıklama anında okur.
> - `assignments` için 5 indeks eklendi (alan + `createdAt` birleştirmesi). Emülatör indeksleri denetlemez; canlıda dağıtımdan sonra filtreler ayrıca denenmeli.
> `MembersPage`:
> - Durum filtresi sunucuda. Sayaçlar `countDocs` (`getCountFromServer`) ile alınır; canlı değildir, açılışta, filtre değişince ve sayfadaki işlemlerden sonra yenilenir.
> - Arama, seçili durumdaki tüm üyelerde yapılır; bu kayıtların tamamı yalnız arama kutusu doluyken okunur. İndeks: `status + createdAt`.
>
> `EventsPage`:
> - Görünüm mantığı `lib/eventLists.ts` içindedir. Ana liste `startsAt` ile sayfalanır; tarihsizler, bekleyen öneriler ve erken kapananlar ayrı küçük sorgularla gelir.
> - Takvim yalnız görünen ayı okur; `.ics` aktarımı tüm kayıtları yalnız tıklamada okur. 3 `events` indeksi eklendi.
>
> `ContentPage`:
> - Sorgular `lib/contentLists.ts` içindedir ve yalnız açık sekmede dinlenir. Panoda bekleyen işlerin tamamı okunur, yalnız "Yayımlandı" sütunu sayfalanır.
> - "Taleplerim ve birimim" tek bir `or()` sorgusudur (kendi talepleri veya yönettiği birimler). Birim onayı bekleyenler ayrı sorguyla her zaman listede tutulur.
> - Takvim yalnız görünen ayı okur. Açılan talep kendi belgesinden okunur. 3 `contentRequests` indeksi eklendi.
> - Yeni talep penceresindeki etkinlik listesi hâlâ tüm etkinlikleri okur (Faz 4).
>
> `AssetsPage`:
> - Durum filtresi sunucuda, sayaçlar `countDocs` ile. Arama ve CSV seçili durumdaki tüm kayıtları kapsar; bunlar yalnız arama yapılınca veya CSV'ye tıklanınca okunur. İndeks: `status + updatedAt`.
> - QR etiketi bağlantısı (`?varlik=`) kaydı doğrudan okur; kayıt ilk sayfada olmasa da açılır.
>
> `ElectionsPage`:
> - Liste `createdAt` ile sayfalanır. İşlem bekleyen seçimler ("Sonuçlandı" dahil, "Görevlere işlendi" ve "İptal edildi" hariç) ayrı sorguyla her zaman listededir. Yeni indeks gerekmez.
>
> `SecretaryLedgerPage`:
> - Tür ve birim filtresi sunucuda, sıralama kayıt tarihine göre. Arama, filtreye uyan tüm kayıtları yalnız arama kutusu doluyken okur. 3 `secretaryLedger` indeksi eklendi.
> - Sorgular ve seçim sabitlemesi `lib/recordLists.ts` içindedir.
>
> `EventRestrictionsPage`:
> - Görünüm filtresi sunucuda. Süresiz etkin kayıtlar (geçmişte: kaldırılanlar) sayfalanır; bitiş tarihi olanlar ayrı sorguyla tamamı okunur, çünkü etkinlikleri güne bağlıdır. 4 `eventRestrictions` indeksi eklendi.
> - Arama, seçili görünümün tamamını yalnız arama kutusu doluyken okur. Kaynak etkinlik kutusu hâlâ tüm etkinlikleri okur (Faz 4).
>
> `HandoverPage` (yönetici görünümü) ve `ReportsPage` arşivi:
> - Yalnız sekme açıkken okunur. İnceleme bekleyen paketler ve (onay yetkisi olana) taslak raporlar ayrı sorguyla her zaman listededir. Yeni indeks gerekmez.
> - `ReportsPage`'in diğer sekmelerini besleyen 7 koleksiyonluk okuma değişmedi (Faz 3).
>
> `HelpPage` (gelen talepler):
> - Yanıt bekleyen talepler ayrı sorguyla her zaman listededir. Yeni indeks gerekmez.
>
> `BoardsPage` (karar defteri):
> - Yönetici görünümünde yıl ve kurul filtresi sunucuda, liste sayfalı. Üye görünümü iki görünürlük sorgusudur; seçilen yılla sınırlandığı için sayfalanmaz.
> - Ekran sırası değişti: en son işlenen karar önce gelir. Eski artan sırada yeni kararlar son sayfada kalırdı. Yazdırılan defter numara sırasını korur ve tüm kayıtları tıklamada sunucudan okur.
> - Yıl seçenekleri en eski ve en yeni kayıttan üretilir. 5 `boardDecisions` indeksi eklendi.
>
> `ActorPage`:
> - Görünüm filtresi sunucuda, bekleyen sayısı `countDocs` ile. İndeks: `status + updatedAt`.
> - Faz 3'teki `events` maddesi de burada yapıldı: etkinlik adı yalnız görünen önerilerin kendi belgesinden okunur.
> - Daraltma, `lib/siteIntegration.tsx` içindeki gizli bir hatayı ortaya çıkardı ve düzeltildi: kayıtlar önbellekteyse arka plan aktarımı onları atlıyordu; eski tam okuma bunu örtüyordu.
> - Öğrenilen ders: bir tam okumayı kaldırmadan önce aynı koleksiyonu dinleyen başka kod olup olmadığına bakılmalı.
>
> Genel:
> - Ortak liste altı `components/ui.tsx` içindeki `LoadMore` bileşenidir.
> - Öğrenilen ders: sıralama, görünümün anlamına uymalı. `createdAt` ile sayfalamak, çok önce oluşturulmuş yaklaşan bir etkinliği ilk sayfadan düşürürdü.
> - Öğrenilen ders: işlem bekleyen kayıtlar sayfalama yüzünden gizlenmemeli; ayrı ve küçük bir sorguyla her zaman gösterilmeli.
> - Öğrenilen ders: liste filtreleri istemcideyse sayfalamadan önce sunucuya taşınmalı. Aksi halde yüklenmemiş kayıtlar filtrede görünmez.

| Dosya | Okunan koleksiyon |
|---|---|
| `pages/admin/AssignmentsPage.tsx:29` | `assignments` |
| `pages/admin/MembersPage.tsx:33` | `members` |
| `pages/events/EventsPage.tsx:32` | `events` |
| `pages/content/ContentPage.tsx:51` | `contentRequests` |
| `pages/assets/AssetsPage.tsx:47` | `assets` |
| `pages/admin/ElectionsPage.tsx:29` | `elections` |
| `pages/admin/EventRestrictionsPage.tsx:19` | `eventRestrictions` |
| `pages/SecretaryLedgerPage.tsx:36` | `secretaryLedger` |
| `pages/HandoverPage.tsx:33` | `handovers` (yönetici görünümü) |
| `pages/reports/ReportsPage.tsx:678` | `reports` (rapor arşivi) |
| `pages/HelpPage.tsx:275` | `feedback` |
| `pages/boards/BoardsPage.tsx:258` | `boardDecisions` (yönetici görünümü) |
| `pages/ActorPage.tsx:17` | `eventPointRequests` (önce durum filtresi eklenir, sonra sayfalanır) |

## Faz 3 – Toplu hesaplama yapan sayfaları daraltma (en büyük kazanç)

> **Durum (2026-12-17): uygulandı.** `RolesPage`, `StatutorySetupPanel` ve `ActorPage` `feat/sayfalama` dalında; `ObligationPanel` ve `ReportsPage` `feat/donem-okuma` dalında. Okuma politikası: [ADR-0049](docs/adr/0049-toplu-hesap-ekranlari-doneme-gore-okur.md).
>
> `RolesPage` ve `StatutorySetupPanel`:
> - İkisi de mevcut ortak `useActiveAssignments()` hook'unu kullanır (`status == 'active'`). Yeni indeks ve kural gerekmedi.
> - Görünen sonuç değişmedi: iki ekran da sonlandırılmış atamaları zaten istemcide eliyordu. Başlangıç ve bitiş zamanı denetimi istemcide kalır, çünkü süresi dolan kayıt sonlandırılana kadar `active` durumundadır.
> - Sayfalama eklenmedi: kartlardaki görevli sayısı ve makam seçimi için aktif atamaların tamamı gerekir.
> - `npm run smoke:statutory` sonlandırılmış, süresi dolmuş, başlamamış ve sayfa açıkken sonlandırılan atamaları iki ekranda sınar.
>
> `ObligationPanel` (artık `components/StatutoryObligationPanel.tsx`) ve `ReportsPage`:
> - Geçmiş kayıtlar dönemle (aylık raporda ayla), açık işler durumla sınırlanır. Yalnız tarihle sınırlamak önceki dönemden kalan işleri gizlerdi.
> - Raporlar sekme sekme okunur; eskiden sayfa açılınca tüm sekmelerin verisi geliyordu.
> - Yalnız sayı gereken 12 yer `getCountFromServer` kullanır: 7'si raporlarda, 5'i yıllık dosya sayılarında.
> - Yükümlülük takibinde dönem seçimi yok; etkin dönem esas alınır. Raporlarda dönem seçimi aylık, dilekçe ve vTools sekmelerindedir.
> - 4 indeks eklendi: `tasks`, `contentRequests`, `meetings`, `governanceCases`. Kurallar değişmedi.
> - Davranış değişiklikleri ADR-0049'un "Sonuçlar" bölümündedir.

- **`ObligationPanel` ve `ReportsPage`:**
  - Okuma, seçilen dönemin tarih aralığıyla sınırlanır.
  - Yalnız sayı gereken yerlerde `getCountFromServer` kullanılır. Bu sayım sorgusu Spark'ta 1.000 kayıt başına 1 okuma sayılır. *(Yapıldı.)*
- **`pages/admin/RolesPage.tsx:43` ve `components/StatutorySetupPanel.tsx:30`:** `assignments` koleksiyonunun tamamı yerine yalnız `status == 'active'` olan atamalar okunur. *(Yapıldı.)*
- **`pages/ActorPage.tsx:18`:** `events` koleksiyonunun tamamı yerine yalnız bekleyen puan taleplerine ait etkinlikler okunur. *(Faz 2 ile birlikte yapıldı.)*

Not: `RolesPage` ve `ActorPage` değişiklikleri küçük olduğu için Faz 1 ile aynı dalda yapılabilir. `ObligationPanel` ve `ReportsPage` hesap mantığını etkilediği için ayrı bir dalda ele alınmalıdır.

## Faz 4 – Açılır listeler ve filtreli okumaların ince ayarı

> **Durum (2026-12-17): uygulandı, `feat/donem-okuma` dalında.** Sorgular `lib/workLists.ts` içindedir.
>
> Etkinlik seçim kutuları (`components/EventSelect.tsx`; içerik talebi, bütçe, kısıtlama ve görev formu):
> - Etkin dönemin etkinlikleri ile tarihi belirsiz veya süreci kapanmamış olanlar listelenir. Yalnız dönem süzgeci bunları gizlerdi.
> - Kayıtta seçili etkinlik eski dönemden olsa da adıyla görünür. Daha eskisi "Önceki dönemlerin etkinliklerini de listele" ile istenince okunur.
> - Kısıtlama sayfası ve görev formu artık etkinlikleri yalnız pencere açıkken okur.
>
> Kişinin görevleri:
> - Ana sayfa ve Görevlerim yalnız açık görevleri okur. Bitenler "Tamamlananları göster" deyince, sayfalı gelir; düğmede artık sayı yazmaz.
> - Görev ayrıntısı kendi belgesinden okunur; görev tamamlanınca pencere kapanmaz.
>
> Birim bazlı okumalar:
> - Birim özeti, birim panosu, projeler, çalışma alanı ve görev formundaki proje listesi daraltıldı.
> - Panoda tamamlananlar en yeni 25 kayıtla gelir. Arama, sorumlu veya öncelik filtresi kullanılınca tamamı okunur.
> - Projeler "Süren / Kapanan" olarak ayrıldı. Proje ilerlemesi ve birim özetindeki proje/iletişim sayıları `getCountFromServer` ile alınır; canlı değildir.
> - Bilinen sınır: panodaki sorumlu listesi yüklenen görevlerden oluşur. Yalnız eski tamamlanmış görevi olan kişi, arama yapılana kadar listede çıkmaz.
>
> 4 indeks eklendi: `tasks` (sorumlu, destek veren ve birim; `status` + `updatedAt`) ve `projects` (birim + `status` + `updatedAt`). Kurallar değişmedi.

### Planın dışında kalan tam okumalar

Faz 4 sonrasında yapılan taramada, yapılandırma koleksiyonları dışında şunlar koleksiyonun tamamını okumayı sürdürüyor. Planda yoktular, dokunulmadı:

- `pages/finance/BudgetsPage.tsx` (`budgets`) ve `pages/finance/SponsorsPage.tsx` (`sponsors`): yetkili görünümünde liste.
- `components/SiteWorkflows.tsx` (`siteAnnouncements`).
- `pages/boards/BoardsPage.tsx` (`boardDecisions`): yalnız "Elle karar ekle" penceresi açıkken.

- **Etkinlik seçim kutuları:** yalnız aktif dönemin etkinliklerini gösterir.
  - `pages/content/ContentPage.tsx:179`
  - `pages/finance/BudgetsPage.tsx:180`
  - `pages/admin/EventRestrictionsPage.tsx:20`
- **Kişinin görevleri:** bugün biten görevler de okunuyor. Durum filtresi eklenir.
  - `pages/DashboardPage.tsx:64`
  - `pages/work/TasksPage.tsx:107`
- **Birim bazlı okumalar:** `assignments`, `projects`, `events` ve `tasks` dönemler boyunca birikiyor. Durum veya dönem filtresi eklenir.
  - `components/UnitOverview.tsx:29-33`

## Kapsam dışı

- **Küçük yapılandırma koleksiyonları:** `units`, `roles`, `terms`, `rooms`, `activityYears`, `petitionTemplates`.
- **Tek kayda bağlı alt koleksiyonlar:** oy pusulaları, görev yorumları, etkinlik katılımcıları, şablon sürümleri.

Bunların hiçbiri sınırsız büyümüyor.

## Her fazda uyulacak kurallar

- **Kurallar değişmez.** Okuma kuralının belirli filtreler istediği sorgularda (örneğin `visibleTo`) `limit` eklemenin kurallarla çakışmadığı `npm run test:e2e` ile doğrulanır.
- **Testler:** her faz sonunda `npm run typecheck`, `npm test`, `npm run test:e2e` ve `npm run smoke` çalıştırılır.
- **Kullanma kılavuzu:** "Daha fazla yükle" düğmesi veya dönem filtresi eklenen ekranlar için `apps/hub/src/lib/manual.ts` aynı commit'te güncellenir.
- **ADR:** dönem bazlı okuma politikası yeni bir mimari karar olduğu için kısa bir ADR yazılır (`docs/adr/_sablon.md`).
- **Git:** her faz ayrı dalda yapılır ve PR ile `main`'e alınır.
