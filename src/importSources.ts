import zerodhaIcon from './assets/imports/zerodha.svg'
import growwIcon from './assets/imports/groww.png'
import indmoneyIcon from './assets/imports/indmoney.png'
import angelOneIcon from './assets/imports/angel-one.ico'

interface ImportSource {
  id: 'zerodha' | 'groww' | 'indmoney' | 'angel-one'
  name: string
  icon: string
  url: string
}

export const IMPORT_SOURCES: readonly ImportSource[] = [
  {
    id: 'zerodha',
    name: 'Zerodha',
    icon: zerodhaIcon,
    url: 'https://support.zerodha.com/category/console/portfolio/console-holdings/articles/holding-report',
  },
  {
    id: 'groww',
    name: 'Groww',
    icon: growwIcon,
    url: 'https://groww.in/user/profile/report',
  },
  {
    id: 'indmoney',
    name: 'INDmoney',
    icon: indmoneyIcon,
    url: 'https://www.indmoney.com/features/tax-centre',
  },
  {
    id: 'angel-one',
    name: 'Angel One',
    icon: angelOneIcon,
    url: 'https://www.angelone.in/support/reports-and-statements/holding-statement',
  },
]
