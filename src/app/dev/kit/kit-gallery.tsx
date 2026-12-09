"use client";

import {
  ArrowLeftRight,
  Bell,
  Info,
  LayoutGrid,
  List,
  MoreHorizontal,
  PiggyBank,
  Plus,
  Sparkles,
  Wallet,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { ChangeLine } from "@/components/money/change-line";
import { Delta } from "@/components/money/delta";
import { HeroAmount } from "@/components/money/hero-amount";
import { InstitutionMark } from "@/components/money/institution-mark";
import { Money } from "@/components/money/money";
import { Monogram } from "@/components/money/monogram";
import { ActionButton } from "@/components/ui/action-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { GlassCard } from "@/components/ui/glass-card";
import { GroupCard } from "@/components/ui/group-card";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ListRow } from "@/components/ui/list-row";
import { NotEnoughData } from "@/components/ui/not-enough-data";
import { PillLinks, PillTabs, tabId, tabPanelId } from "@/components/ui/pill-tabs";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

// Fictional data only.
const HUBS = ["home", "money", "plan", "invest", "coach"] as const;
type Hub = (typeof HUBS)[number];
const TABS = ["portfolio", "ideas", "history", "alerts"] as const;
type Tab = (typeof TABS)[number];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="eyebrow">{title}</h2>
      {children}
    </section>
  );
}

export function KitGallery({ intlLocale }: { intlLocale: string }) {
  const [hub, setHub] = useState<Hub>("invest");
  const [value, setValue] = useState(1_204_430);
  const [range, setRange] = useState("1M");
  const [group, setGroup] = useState("broker");
  const [tab, setTab] = useState<Tab>("portfolio");
  const money = { currency: "EUR", intlLocale };

  return (
    <div data-hub={hub} className="relative min-h-dvh overflow-hidden">
      {/* A still stand-in for the ambient backdrop the shell PR adds. */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            "radial-gradient(60% 50% at 20% 0%, var(--tide-1), transparent 70%), radial-gradient(50% 40% at 90% 10%, var(--tide-2), transparent 70%), var(--tide-3)",
        }}
      />
      <main className="mx-auto max-w-5xl space-y-10 px-5 py-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="eyebrow">Tides</p>
            <h1 className="text-display">Component kit</h1>
          </div>
          <SegmentedControl
            label="Hub"
            value={hub}
            onChange={setHub}
            options={HUBS.map((h) => ({ value: h, label: h[0]!.toUpperCase() + h.slice(1) }))}
          />
        </header>

        <Section title="Hero">
          <GlassCard className="space-y-3">
            <div className="flex items-center gap-2 text-callout text-ink-2">
              Portfolio value
              <Popover>
                <PopoverTrigger asChild>
                  <IconButton label="What's in this figure" variant="plain" size="sm">
                    <Info />
                  </IconButton>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-72 space-y-2 text-callout">
                  <p className="text-headline">Breakdown</p>
                  <div className="flex justify-between">
                    <span className="text-ink-2">Money put in</span>
                    <Money cents={1_050_000} {...money} />
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-2">Unrealised gain</span>
                    <Money
                      cents={154_430}
                      signDisplay="exceptZero"
                      {...money}
                      className="text-gain"
                    />
                  </div>
                </PopoverContent>
              </Popover>
            </div>
            <HeroAmount cents={value} {...money} />
            <ChangeLine cents={11_230} ratio={0.0089} period="today" {...money} />
            <div className="flex flex-wrap gap-2 pt-2">
              <Button size="sm" variant="glass" onClick={() => setValue((v) => v + 98_765)}>
                Roll up
              </Button>
              <Button
                size="sm"
                variant="glass"
                onClick={() => setValue((v) => Math.max(0, v - 123_456))}
              >
                Roll down
              </Button>
              <SegmentedControl
                label="Range"
                size="sm"
                value={range}
                onChange={setRange}
                options={["1W", "1M", "3M", "YTD", "1Y", "ALL"].map((r) => ({
                  value: r,
                  label: r,
                }))}
              />
            </div>
            <div className="flex gap-3 pt-2">
              <ActionButton Icon={Plus} label="Trade" primary />
              <ActionButton Icon={ArrowLeftRight} label="Transfer" />
              <ActionButton Icon={Sparkles} label="Ask coach" />
              <ActionButton Icon={MoreHorizontal} label="More" />
            </div>
          </GlassCard>
        </Section>

        <Section title="Buttons">
          <div className="flex flex-wrap items-center gap-2">
            <Button>Primary</Button>
            <Button variant="glass">Glass</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="destructive">Delete</Button>
            <Button variant="link">Link</Button>
            <Button size="sm">Small</Button>
            <Button size="lg">Large</Button>
            <Button disabled>Disabled</Button>
            <IconButton label="Notifications">
              <Bell />
            </IconButton>
          </div>
        </Section>

        <Section title="Navigation">
          <PillLinks
            label="Money sections"
            items={[
              { href: "/dev/kit", label: "Transactions", active: true },
              { href: "/dev/kit#a", label: "Accounts", active: false },
              { href: "/dev/kit#s", label: "Subscriptions", active: false },
              { href: "/dev/kit#t", label: "Travels", active: false },
            ]}
          />
          <PillTabs
            label="Investments"
            idBase="kit"
            value={tab}
            onChange={setTab}
            tabs={TABS.map((t) => ({ value: t, label: t[0]!.toUpperCase() + t.slice(1) }))}
          />
          <div
            role="tabpanel"
            id={tabPanelId("kit", tab)}
            aria-labelledby={tabId("kit", tab)}
            className="text-callout text-ink-2"
          >
            Showing the {tab} panel.
          </div>
        </Section>

        <Section title="Group card and rows">
          <div className="mb-2">
            <SegmentedControl
              label="Group holdings by"
              value={group}
              onChange={setGroup}
              options={[
                { value: "broker", label: "Broker", Icon: LayoutGrid },
                { value: "asset", label: "Asset type", Icon: List },
                { value: "robo", label: "Robo-advisor", Icon: Sparkles },
              ]}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <GroupCard
              collapsible
              title="Trade Republic"
              subtitle="3 holdings"
              leading={<InstitutionMark name="Trade Republic" />}
              trailing={<Money cents={842_015} {...money} />}
            >
              <ListRow
                leading={<Monogram name="NVIDIA" code="NVDA" />}
                title="NVIDIA"
                subtitle="2,27 NVDA · 133,10 $"
                value={<Money cents={27_640} {...money} />}
                valueSub={<Delta ratio={0.124} intlLocale={intlLocale} />}
                onClick={() => undefined}
              />
              <ListRow
                leading={<Monogram name="MSCI World" code="IWDA" />}
                title="iShares Core MSCI World"
                subtitle="61,4 IWDA · 102,30 €"
                value={<Money cents={628_120} {...money} />}
                valueSub={<Delta ratio={-0.018} intlLocale={intlLocale} />}
                onClick={() => undefined}
              />
              <ListRow
                leading={<Monogram name="Gold" code="XAU" />}
                title="Gold"
                subtitle="0,05 oz"
                value={<Money cents={186_255} {...money} />}
                valueSub={<Delta ratio={0.0002} intlLocale={intlLocale} />}
              />
            </GroupCard>
            <GroupCard
              title="Emergency fund"
              subtitle="4.2 months covered"
              leading={
                <span className="flex size-10 items-center justify-center rounded-control bg-glass-2 text-hub-accent">
                  <PiggyBank className="size-5" />
                </span>
              }
              trailing={<Money cents={630_000} {...money} />}
            >
              <div className="space-y-2 px-3 py-2">
                <Progress
                  value={0.7}
                  label="Emergency fund"
                  valueText="70% of 6 months"
                  tone="hub"
                />
                <div className="flex flex-wrap gap-2">
                  <Badge tone="gain">On track</Badge>
                  <Badge tone="loss">Overspent</Badge>
                  <Badge tone="warn">Price up</Badge>
                  <Badge tone="brand">New</Badge>
                  <Badge>Imported</Badge>
                  <Badge tone="outline" size="sm">
                    Manual
                  </Badge>
                </div>
              </div>
            </GroupCard>
          </div>
        </Section>

        <Section title="Forms and sheet">
          <GlassCard className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="kit-name">Name</Label>
              <Input id="kit-name" placeholder="Holiday fund" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="kit-kind">Kind</Label>
              <Select id="kit-kind" defaultValue="savings">
                <option value="spending">Spending</option>
                <option value="savings">Savings</option>
                <option value="emergency">Emergency fund</option>
              </Select>
            </div>
            <div className="flex items-center justify-between gap-3 self-end rounded-control border border-stroke px-3.5 py-2.5 text-callout">
              <label htmlFor="kit-networth">Include in net worth</label>
              <Switch id="kit-networth" defaultChecked />
            </div>
            <Sheet>
              <SheetTrigger asChild>
                <Button variant="glass" className="md:col-span-3 md:justify-self-start">
                  <Wallet /> Open a sheet
                </Button>
              </SheetTrigger>
              <SheetContent>
                <SheetHeader>
                  <SheetTitle>Add an account</SheetTitle>
                  <SheetDescription>
                    Bottom sheet on phones, side panel from 768px.
                  </SheetDescription>
                </SheetHeader>
                <div className="space-y-1.5">
                  <Label htmlFor="kit-balance">Balance</Label>
                  <Input id="kit-balance" inputMode="decimal" placeholder="0,00" />
                </div>
                <SheetFooter>
                  <Button>Save</Button>
                </SheetFooter>
              </SheetContent>
            </Sheet>
          </GlassCard>
        </Section>

        <Section title="States">
          <div className="grid gap-4 md:grid-cols-3">
            <GlassCard className="space-y-3">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-10 w-48" />
              <Skeleton className="h-24 w-full" />
            </GlassCard>
            <GlassCard padding="sm">
              <NotEnoughData />
            </GlassCard>
            <GlassCard padding="none">
              <EmptyState
                compact
                Icon={Wallet}
                title="No accounts yet"
                description="Connect a bank or add one by hand."
                action={<Button size="sm">Add account</Button>}
              />
            </GlassCard>
          </div>
        </Section>
      </main>
    </div>
  );
}
