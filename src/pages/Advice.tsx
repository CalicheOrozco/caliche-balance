import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { FiChevronRight, FiMessageCircle, FiTrash2 } from "react-icons/fi";
import { Link } from "react-router";
import { ADVICE_TOPICS, type AdviceDto, type AdviceTopic } from "../../shared/advice.ts";
import { api } from "../api.ts";
import { useI18n } from "../i18n.tsx";
import { LinkList } from "../links.tsx";
import { BackLink, Card, useFormat } from "../ui.tsx";

export function useAdvice() {
  return useQuery({ queryKey: ["advice"], queryFn: api.advice });
}

const PinIcon = ({ filled }: { filled: boolean }) => (
  <svg width={16} height={16} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" />
  </svg>
);

/** Every piece of advice, pinned first; opening the page marks the new ones as read. */
export function AdvicePage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const query = useAdvice();
  const list = query.data ?? [];
  const [topic, setTopic] = useState<AdviceTopic | "all">("all");
  // Which ones were new when the page opened, so they keep their mark after being marked read.
  const fresh = useRef<Set<string> | null>(null);
  if (query.data && fresh.current === null) fresh.current = new Set(query.data.filter((a) => a.readAt === null).map((a) => a.id));
  const markRead = useMutation({ mutationFn: api.readAdvice, onSuccess: () => queryClient.invalidateQueries({ queryKey: ["advice"] }) });
  const unread = list.some((a) => a.readAt === null);
  useEffect(() => {
    if (unread && !markRead.isPending) markRead.mutate();
  }, [unread]); // eslint-disable-line react-hooks/exhaustive-deps

  const topics = ADVICE_TOPICS.filter((x) => list.some((a) => a.topic === x));
  const shown = topic === "all" ? list : list.filter((a) => a.topic === topic);

  return (
    <div className="flex flex-col gap-3.5">
      <BackLink to="/" label={t("advice.back")} />
      <div className="flex flex-col gap-0.5 px-1">
        <h1 className="text-[28px] leading-8.5 font-extrabold tracking-[-0.02em]">{t("advice.title")}</h1>
        <p className="text-[13px] font-semibold text-muted">{t("advice.subtitle")}</p>
      </div>

      {query.isPending ? (
        <p className="py-10 text-center text-muted">…</p>
      ) : list.length === 0 ? (
        <Card className="flex flex-col gap-2">
          <h2 className="text-lg font-extrabold">{t("advice.empty")}</h2>
          <p className="text-[15px] font-medium text-ink-2">{t("advice.emptyHow")}</p>
        </Card>
      ) : (
        <>
          {topics.length > 1 && (
            <div role="group" aria-label={t("advice.topics")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
              {(["all", ...topics] as const).map((x) => (
                <button
                  key={x}
                  type="button"
                  aria-pressed={topic === x}
                  onClick={() => setTopic(x)}
                  className={`min-h-9 shrink-0 rounded-full px-3.5 text-sm font-bold ${topic === x ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink-2"}`}
                >
                  {t(`advice.topic.${x}`)}
                </button>
              ))}
            </div>
          )}
          {shown.length === 0 ? (
            <Card className="text-center text-sm font-semibold text-ink-2">{t("advice.noneInTopic")}</Card>
          ) : (
            shown.map((a) => <AdviceItem key={a.id} advice={a} isNew={fresh.current?.has(a.id) ?? false} />)
          )}
        </>
      )}
    </div>
  );
}

function AdviceItem({ advice, isNew }: { advice: AdviceDto; isNew: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["advice"] });
  const pin = useMutation({ mutationFn: () => api.pinAdvice(advice.id, !advice.pinned), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api.deleteAdvice(advice.id), onSuccess: refresh });
  return (
    <Card className={`flex flex-col gap-2.5 ${advice.pinned ? "border-2 border-brand" : ""}`}>
      <div className="flex items-center gap-2 text-xs font-bold">
        <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-ink-2">{t(`advice.topic.${advice.topic}`)}</span>
        {isNew && <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-brand-text">{t("advice.new")}</span>}
        {advice.pinned && <span className="text-brand-text">{t("advice.pinned")}</span>}
        <span className="ml-auto text-muted">{f.date(advice.createdAt)}</span>
      </div>
      <h2 className="text-[17px] leading-5.5 font-extrabold">{advice.title}</h2>
      <p className="text-[15px] leading-5.5 font-medium whitespace-pre-line text-ink-2">{advice.body}</p>
      <LinkList links={advice.links} />
      <div className="flex gap-2">
        <button
          type="button"
          aria-pressed={advice.pinned}
          disabled={pin.isPending}
          onClick={() => pin.mutate()}
          className="flex min-h-10 items-center gap-1.5 rounded-full bg-surface-2 px-3.5 text-sm font-bold text-ink-2"
        >
          <PinIcon filled={advice.pinned} /> {advice.pinned ? t("advice.unpin") : t("advice.pin")}
        </button>
        <button
          type="button"
          disabled={remove.isPending}
          onClick={() => confirm(t("advice.deleteConfirm")) && remove.mutate()}
          className="flex min-h-10 items-center gap-1.5 rounded-full px-3 text-sm font-bold text-bad-text"
        >
          <FiTrash2 size={14} aria-hidden /> {t("advice.delete")}
        </button>
      </div>
    </Card>
  );
}

/** Today's card: the newest unread advice (or the newest one) and how many are new. */
export function AdviceCard() {
  const { t, tf } = useI18n();
  const list = useAdvice().data;
  if (!list) return null;
  const unread = list.filter((a) => a.readAt === null);
  const newest = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const top = unread.length ? [...unread].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] : newest[0];
  return (
    <Link to="/consejos" className="flex items-center gap-3 rounded-3xl border border-line bg-surface p-4 text-ink shadow-card">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-brand-soft text-brand-text" aria-hidden>
        <FiMessageCircle size={21} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="text-[13px] font-bold text-ink-2">{t("advice.cardTitle")}</span>
          {unread.length > 0 && (
            <span className="rounded-full bg-brand px-2 py-px text-[11px] font-extrabold text-brand-ink">
              {unread.length === 1 ? t("advice.cardNewOne") : tf("advice.cardNew", { n: unread.length })}
            </span>
          )}
        </span>
        {top ? (
          <span className="line-clamp-2 text-[15px] leading-5 font-extrabold">{top.title}</span>
        ) : (
          <span className="text-sm font-semibold text-muted">{t("advice.cardEmpty")}</span>
        )}
      </span>
      <FiChevronRight size={18} strokeWidth={2.4} className="shrink-0 text-muted" aria-hidden />
    </Link>
  );
}
