# ADR-0049: Toplu hesap yapan ekranlar geçmişi döneme göre, açık işleri tarihten bağımsız okur

- **Durum:** Kabul Edildi
- **Tarih:** 2026-12-17
- **Karar vericiler:** TechOps (depo sahibi)
- **Onay kaydı:** Depo sahibinin 2026-12-17 tarihli talimatı; PR bağlantısı birleştirmede eklenir.
- **İlgili:** ADR-0017, ADR-0039, `PAGINATION_PLAN.md` Faz 3

## Bağlam

Firebase Spark planı günde 50.000 doküman okumaya izin verir (ADR-0017). Raporlar sayfası ve tüzük yükümlülük takibi liste göstermez, hesap yapar; bunun için sırasıyla 7 ve 9 koleksiyonun tamamını okuyordu. Veri dönemler boyunca biriktiğinden her açılışın maliyeti sürekli artıyordu. "Daha fazla yükle" burada çözüm değildir: eksik veriyle yapılan hesap yanlış sonuç verir.

Yalnız tarihle sınırlamak da yanlıştır. Önceki dönemden kalan arşivsiz etkinlik, bekleyen dilekçe veya iade edilmemiş zimmet hâlâ iştir; dönem değişince ekrandan kaybolmamalıdır.

## Karar

1. **Geçmiş kayıtlar dönemle sınırlanır.** Tamamlanmış işlerden hesaplanan sonuçlar yalnız seçili dönemin (aylık raporda seçili ayın) kayıtlarını okur.
2. **Açık işler durumla sınırlanır, tarihle sınırlanmaz.** Bunlar durum süzgeciyle ayrıca okunur ve hangi dönemden kalırsa kalsın gösterilir.
3. **Yalnız sayı gereken yerde kayıt indirilmez;** `getCountFromServer` kullanılır. Sayım alınamazsa sıfır gösterilmez, hata gösterilir ve rapor arşive kaydedilemez.
4. **Dönem yoksa son bir yıl okunur.** Sınırsız okumaya dönülmez. Etkin dönem bitmiş, yenisi açılmamışsa aralık bugüne uzar.
5. **Devir kontrolleri bir önceki dönemin başından başlar.** Görevler dönem sonunda bittiği için devirleri yeni dönemde tamamlanır.

## Değerlendirilen seçenekler

| Seçenek | Artılar | Eksiler |
|---|---|---|
| Dönem + açık iş süzgeci (seçilen) | Okuma birikimle artmaz; açık iş kaybolmaz | Kaynak başına birden çok sorgu ve 4 yeni indeks |
| Yalnız dönem aralığı | En basit | Önceki dönemden kalan açık işler gizlenir |
| Toplamları özet belgede tutmak | En az okuma | Sunucu kodu yok (ADR-0017); istemcinin yazdığı toplamlar kurallarla doğrulanamaz |

## Sonuçlar

**Olumlu:**
- Okuma, toplam geçmişe değil bir dönemin hacmine ve açık iş sayısına bağlıdır.
- Raporlar sekmelere göre okunur; açılmayan sekmenin verisi indirilmez.

**Olumsuz / maliyet (görünen davranış değişiklikleri):**
- Dilekçe metrikleri ve vTools listesi tüm zamanları değil seçili dönemi gösterir. vTools'ta önceki dönemlerden bildirilmemiş etkinlikler yine listelenir.
- Aylık rapordaki bütçe toplamı tüm bütçeler değil, `termId` alanı seçili dönem olan bütçelerdir. Dönemi boş olan bütçe toplanmaz.
- Haftalık raporun birim tablosunda açık görevi ve son yedi günde biten görevi olmayan birim satırı çıkmaz.
- Devamsızlık sayısı dönem başında sıfırdan başlar. Dönem içinde hiç haftalık rapor yoksa süre dönem başından hesaplanır.
- İki dönemden eski, devri hiç yapılmamış görevler devir uyarısı üretmez. Üzerinde demirbaş kalan kişi yine uyarı verir.
- Sayımlar canlı değildir; sekme yeniden açılınca yenilenir.

**Riskler ve önlemler:**
- Emülatör eksik indeksi yakalamaz. İndeksler arayüzden önce yayımlanır ve hazır olmaları beklenir.
- Yeni bir yükümlülük türü eklenirken kaynağının hangi gruba (geçmiş / açık iş) girdiği belirlenmezse kayıt sessizce dışarıda kalabilir. `flow.emulator.test.ts` sınırlı okumayı tam okumayla karşılaştırır; yeni tür bu teste de eklenir.

## Uygulama notları

- Dönem aralıkları: `apps/hub/src/lib/periods.ts`
- Yükümlülük sorguları: `apps/hub/src/lib/obligationQueries.ts`, ekran: `apps/hub/src/components/StatutoryObligationPanel.tsx`
- Raporlar: `apps/hub/src/pages/reports/ReportsPage.tsx`; sayımlar `lib/hooks.ts` içindeki `useCounts` ile yapılır.
- Etkinliğin `startsAt` alanı metindir ve iki biçimde olabilir. Sorgu sınırı birer gün geniş tutulur, kesin karşılaştırma istemcide yapılır.
- Güvenlik kuralları değişmedi.
