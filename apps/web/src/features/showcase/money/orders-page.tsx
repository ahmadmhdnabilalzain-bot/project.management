import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../../components/ui/skeleton';
import type { PageProps } from '../define-area';
import {
  Facts,
  Figures,
  LinkedRecords,
  RecordLink,
  Register,
  ShowcaseHeader,
  StatusPill,
  Timeline,
  type BadgeTone,
} from '../ui';
import { useViewer } from '../viewer';
import { ownMoney } from './access';
import { useMoney, type Invoice, type Order } from './data';
import { moneyPage, useMoneyFormat } from './strings';

const orderTones: Record<Order['status'], BadgeTone> = {
  ordered: 'neutral',
  part_delivered: 'info',
  delivered: 'success',
  late: 'danger',
};
const STATUSES = ['late', 'ordered', 'part_delivered', 'delivered'] as const;

type InvoiceState = 'paid' | 'due' | 'overdue';
const stateOf = (invoice: Invoice): InvoiceState =>
  invoice.paid_day !== null ? 'paid' : invoice.due_day < 0 ? 'overdue' : 'due';
const invoiceTones: Record<InvoiceState, BadgeTone> = {
  paid: 'success',
  due: 'info',
  overdue: 'danger',
};

function Orders({ recordId }: PageProps) {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const viewer = useViewer();
  const data = useMoney(viewer);
  if (!viewer || !data) return <Skeleton />;
  const { orders, invoices } = ownMoney(viewer, data);
  const order = orders.find((each) => each.id === recordId);
  const invoice = invoices.find((each) => each.id === recordId);
  const invoiceStatus = (each: Invoice) => (
    <StatusPill tone={invoiceTones[stateOf(each)]}>
      {t(`invoiceStatus.${stateOf(each)}`)}
    </StatusPill>
  );

  if (order) {
    return (
      <div className="flex flex-col gap-4">
        <ShowcaseHeader
          title={format.pick(order.description, order.description_ar)}
          breadcrumbs={[{ label: t('orders'), to: 'money/orders' }, { label: order.number }]}
          subtitle={
            <span className="flex flex-wrap gap-2">
              <StatusPill tone={orderTones[order.status]}>
                {t(`orderStatus.${order.status}`)}
              </StatusPill>
              {order.before_approval && (
                <StatusPill tone="warning">{t('beforeApproval')}</StatusPill>
              )}
            </span>
          }
        />
        <Facts
          facts={[
            { label: t('number'), value: order.number },
            { label: t('supplier'), value: order.supplier },
            { label: t('package'), value: order.package },
            { label: t('value'), value: format.number(order.value_aed) },
          ]}
        />
        {order.before_approval && <p>{t('beforeApprovalWhy')}</p>}
        <Timeline
          steps={[
            { id: 'ordered', when: format.date(order.ordered_date), title: t('timeline.ordered') },
            { id: 'due', when: format.date(order.delivery_date), title: t('timeline.delivery') },
          ]}
        />
        <LinkedRecords refId={`money/orders/${order.id}`} />
      </div>
    );
  }
  if (invoice) {
    return (
      <div className="flex flex-col gap-4">
        <ShowcaseHeader
          title={invoice.number}
          breadcrumbs={[{ label: t('orders'), to: 'money/orders' }, { label: invoice.number }]}
          subtitle={invoiceStatus(invoice)}
        />
        <Facts
          facts={[
            { label: t('amount'), value: format.number(invoice.amount_aed) },
            { label: t('received'), value: format.date(invoice.received_date) },
            { label: t('due'), value: format.date(invoice.due_date) },
            {
              label: t('paid'),
              value: invoice.paid_date ? format.date(invoice.paid_date) : t('notYet'),
            },
          ]}
        />
        <LinkedRecords refId={`money/orders/${invoice.id}`} />
      </div>
    );
  }

  const unpaid = invoices.filter((each) => stateOf(each) !== 'paid');
  const sum = (amounts: readonly number[]) => format.number(amounts.reduce((s, a) => s + a, 0));
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('orders')} description={`${t('ordersHint')} ${t('amounts')}`} />
      <Figures
        tiles={[
          { label: t('ordersValue'), value: sum(orders.map((o) => o.value_aed)) },
          {
            label: t('lateOrders'),
            value: format.number(orders.filter((o) => o.status === 'late').length),
          },
          { label: t('unpaidInvoices'), value: sum(unpaid.map((i) => i.amount_aed)) },
          {
            label: t('overdueInvoices'),
            value: format.number(unpaid.filter((i) => stateOf(i) === 'overdue').length),
          },
        ]}
      />
      <Register
        caption={t('orders')}
        rows={orders}
        getRowId={(o) => o.id}
        searchText={(o) => `${o.number} ${o.supplier} ${o.description} ${o.description_ar}`}
        filters={[
          {
            key: 'status',
            label: t('status'),
            options: STATUSES.map((value) => ({ value, label: t(`orderStatus.${value}`) })),
            valueOf: (o) => o.status,
          },
        ]}
        columns={[
          {
            key: 'number',
            header: t('number'),
            cell: (o) => <RecordLink to={`money/orders/${o.id}`}>{o.number}</RecordLink>,
            sortBy: (o) => o.number,
          },
          {
            key: 'supplier',
            header: t('supplier'),
            cell: (o) => o.supplier,
            sortBy: (o) => o.supplier,
          },
          {
            key: 'description',
            header: t('description'),
            cell: (o) => format.pick(o.description, o.description_ar),
          },
          {
            key: 'delivery',
            header: t('delivery'),
            cell: (o) => format.date(o.delivery_date),
            sortBy: (o) => o.delivery_date,
          },
          {
            key: 'status',
            header: t('status'),
            cell: (o) => (
              <span className="flex flex-wrap gap-1">
                <StatusPill tone={orderTones[o.status]}>{t(`orderStatus.${o.status}`)}</StatusPill>
                {o.before_approval && <StatusPill tone="warning">{t('beforeApproval')}</StatusPill>}
              </span>
            ),
          },
          {
            key: 'value',
            header: t('value'),
            align: 'end',
            cell: (o) => format.number(o.value_aed),
            sortBy: (o) => o.value_aed,
          },
        ]}
      />
      <h2 className="text-lg font-medium">{t('invoices')}</h2>
      <ul className="flex flex-col divide-y divide-divider rounded-card border border-card-line bg-surface">
        {[...unpaid]
          .sort((a, b) => a.due_date.localeCompare(b.due_date))
          .map((each) => (
            <li key={each.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
              <RecordLink to={`money/orders/${each.id}`}>{each.number}</RecordLink>
              <span className="text-sm text-text-muted">
                {t('due')}: {format.date(each.due_date)}
              </span>
              {invoiceStatus(each)}
              <span className="ms-auto tabular-nums">{format.number(each.amount_aed)}</span>
            </li>
          ))}
      </ul>
    </div>
  );
}

export const OrdersPage = moneyPage(Orders);
