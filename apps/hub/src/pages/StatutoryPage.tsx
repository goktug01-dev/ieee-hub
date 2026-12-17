import { Alert, Stack, Tabs } from '@mantine/core';
import { useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { useDoc } from '../lib/hooks';
import { useOrg } from '../lib/org';
import { hasPermission, hasRoleKey } from '../lib/access';
import { StatutoryCasePanel } from '../components/StatutoryCasePanel';
import { StatutorySetupPanel } from '../components/StatutorySetupPanel';
import { StatutoryActivityPanel } from '../components/StatutoryActivityPanel';
import { StatutoryAssemblyPanel } from '../components/StatutoryAssemblyPanel';
import { StatutoryBackupPanel } from '../components/StatutoryBackupPanel';
import { StatutoryObligationPanel } from '../components/StatutoryObligationPanel';
import { ErrorAlert, PageHeader, SectionLoader } from '../components/ui';
import type { StatutoryPolicy } from '../lib/statutoryTypes';
import { statutoryTab } from '../lib/statutoryNavigation';

export function StatutoryPage() {
  const {terms}=useOrg();
  const {access,orgSettings}=useAuth();const [params,setParams]=useSearchParams();
  const pointer=useDoc<{policyId:string}>('settings/statutory');
  const source=useDoc<StatutoryPolicy>(pointer.data?`statutoryPolicies/${pointer.data.policyId}`:null);
  const p=source.data,configure=hasPermission(access,'org.manage');
  const privilege=hasPermission(access,'governance.read')||hasPermission(access,'members.manage')||hasPermission(access,'secretary.ledger.manage');
  const roleReview=!!p&&['president','internal','secretary','finance','external','technical','audit','advisor','actor','techops'].some(r=>hasRoleKey(access,p.roles[r]));
  const oversight=privilege||roleReview;
  const tab=statutoryTab(params,oversight,configure);
  const changeTab=(value:string|null)=>{const next=new URLSearchParams(params);next.set('sekme',value||'dosyalar');if(value!=='dosyalar')next.delete('dosya');setParams(next);};
  const privateReview=!!p&&(hasRoleKey(access,p.roles.audit)||hasRoleKey(access,p.roles.advisor));
  return <Stack><PageHeader title="Tüzük süreçleri" description="Makam onayları, yazılı savunma ve itiraz, aktif üyelik, süreler ve devir yükümlülükleri."/><ErrorAlert error={pointer.error||source.error}/>
    {pointer.loading||source.loading?<SectionLoader/>:!p?<><Alert>Tüzük süreç ayarları henüz yayımlanmadı. İlk kurulumda onay verecek makamların rollerini seçip takvimi kontrol edin.</Alert>{configure&&<StatutorySetupPanel policy={null}/>}</>:<Tabs value={tab} onChange={changeTab} keepMounted={false}><Tabs.List><Tabs.Tab value="dosyalar">Süreç dosyaları</Tabs.Tab>{oversight&&<Tabs.Tab value="takip">Süre ve yükümlülük takibi</Tabs.Tab>}<Tabs.Tab value="aktiflik">Aktif üyelik ve yıl</Tabs.Tab>{oversight&&<Tabs.Tab value="genelkurul">Genel Kurul</Tabs.Tab>}{oversight&&<Tabs.Tab value="yedek">Yedek ve yıllık arşiv</Tabs.Tab>}{configure&&<Tabs.Tab value="ayarlar">Yapılandırma</Tabs.Tab>}</Tabs.List>
      <Tabs.Panel value="dosyalar" pt="md"><StatutoryCasePanel policy={p} policyId={pointer.data!.policyId} oversight={oversight} privateReview={privateReview} terms={terms}/></Tabs.Panel>
      <Tabs.Panel value="takip" pt="md">{oversight&&<StatutoryObligationPanel policy={p} termId={orgSettings.activeTermId}/>}</Tabs.Panel>
      <Tabs.Panel value="aktiflik" pt="md"><StatutoryActivityPanel policy={p}/></Tabs.Panel>
      <Tabs.Panel value="genelkurul" pt="md">{oversight&&<StatutoryAssemblyPanel/>}</Tabs.Panel>
      <Tabs.Panel value="yedek" pt="md">{oversight&&<StatutoryBackupPanel policy={p}/>}</Tabs.Panel>
      <Tabs.Panel value="ayarlar" pt="md">{configure&&<StatutorySetupPanel policy={p}/>}</Tabs.Panel>
    </Tabs>}
  </Stack>;
}
