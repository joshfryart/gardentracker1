# Plant catalog sources

## Zone rule

**Rule: a perennial, shrub, bulb, fruit or perennial herb is included only if a reputable page rates it hardy to USDA zone 4 or colder (zoneMin <= 4).**

Why: Canada's official zones (Natural Resources Canada) are built from several climate factors (winter lows, frost-free days, summer rain, snow depth, wind and more), not only the coldest winter night that the USDA map uses. NRCan publishes USDA-style extreme-minimum maps separately for that reason. Canadian horticulture guides give the rule of thumb that a Canadian zone number runs about one higher than the USDA number for the same place, so a plant tagged USDA 4 is roughly Canadian 5. That puts Canadian 5b at about USDA 4b, and requiring USDA 4 or colder keeps every hardy pick at or below the garden's real winter.

- Canada's Plant Hardiness Site (NRCan), the Canadian map and the separate USDA-method maps: https://planthardiness.gc.ca/?lang=e&m=1
- NRCan, "In the zone" (the factors behind Canadian zones): https://natural-resources.canada.ca/stories/simply-science/zone-canada-s-plant-hardiness-zone-maps-website-get-update
- Prairie Gardens, "add one to the USDA zone" with an example of USDA 4 equalling Canadian 5: https://prairiegardens.org/garden-centre/canadian-hardiness-zones-are-not-the-same-as-us-hardiness-zones/
- Landscape Ontario / Horticultural Trades Association, "about a one zone difference": https://horttrades.com/plant-hardiness-zone-maps-are-not-created-equal

## Invasive screen

Plants checked against the NB and NS Invasive Species Councils' 2023 guide, and these were left out on purpose: large-leaved lupine, rugosa rose, multiflora rose, butterfly bush, the honeysuckles listed there (haskap among them), goutweed, purple loosestrife, Japanese knotweed, dame's rocket, yellow iris, periwinkle, silvergrass and common valerian.
https://static1.squarespace.com/static/6144adb9289b694822c3db7b/t/64b5e40fb06b181f430f9a9f/1689642006927/NBISC-NSISC+Invasive+Species+Guide_2023_EN.pdf

## Field notes

- zoneMin and zoneMax are USDA numbers taken from the hardiness page cited for each plant. Annuals and vegetables are null because they are grown fresh each year.
- tender = true means a plant that can't winter outdoors here and gets lifted or brought in: dahlia, gladiolus, canna, zonal geranium and rosemary. Their zone numbers come from NC State Extension (dahlia, gladiolus, canna and rosemary pages), but source is null as the brief asked.
- For vegetables and fruit, `bloom` holds the usual harvest months in a zone 5 Maritime garden. For flowers it holds bloom months, shifted later than the southern sources to fit a Maritime Canada garden.
- Tips are written fresh, not copied from the pages.

## Dropped: failed the zone rule

| Plant | Rating found | Page |
|---|---|---|
| English lavender (Lavandula angustifolia) | USDA 5 to 9 | https://plants.ces.ncsu.edu/plants/lavandula-angustifolia/ |
| Shasta daisy (Leucanthemum x superbum) | USDA 5 to 9 | https://plants.ces.ncsu.edu/plants/leucanthemum-x-superbum/ |
| Garden mum (Chrysanthemum x morifolium) | USDA 5 to 9 | https://plants.ces.ncsu.edu/plants/chrysanthemum-x-morifolium/ |
| English primrose (Primula vulgaris) | USDA 5 to 10 | https://plants.ces.ncsu.edu/plants/primula-vulgaris/ |
| Forsythia (Forsythia x intermedia) | USDA 5 to 8 | https://plants.ces.ncsu.edu/plants/forsythia-x-intermedia/ |
| Common thyme (Thymus vulgaris) | USDA 5 to 9 | https://plants.ces.ncsu.edu/plants/thymus-vulgaris/ |

## Sources disagreed: kept on the second source

NC State Extension rated these warmer than zone 4. A second reputable page rated them zone 4 or colder, and that page is the one cited.

- Catmint: NC State gives 5 to 9, Missouri Botanical Garden gives 3 to 8.
- Blanket flower: NC State gives 7 to 10, Missouri Botanical Garden gives 3 to 10.
- Russian sage: NC State gives 5 to 9, University of Wisconsin Extension gives 4 to 9.
- Hollyhock: NC State gives 5 to 9, the KPU Plant Database gives zone 3 (-40 to -34 C).
- Strawberry: NC State gives 5 to 9. University of Minnesota Extension says northern varieties are hardy in zone 4 when mulched with straw over winter. The zoneMax of 9 comes from NC State.
- Bearded iris: NC State lists no zone, Missouri Botanical Garden gives 3 to 10.

## Hardiness source for each plant

| id | Name | USDA zones | Source |
|---|---|---|---|
| purple-coneflower | Purple coneflower | 3-8 | https://plants.ces.ncsu.edu/plants/echinacea-purpurea/ |
| black-eyed-susan | Black-eyed Susan | 3-9 | https://plants.ces.ncsu.edu/plants/rudbeckia-fulgida/ |
| bee-balm | Bee balm | 4-9 | https://plants.ces.ncsu.edu/plants/monarda-didyma/ |
| garden-phlox | Garden phlox | 4-8 | https://plants.ces.ncsu.edu/plants/phlox-paniculata/ |
| creeping-phlox | Creeping phlox | 3-9 | https://plants.ces.ncsu.edu/plants/phlox-subulata/ |
| daylily | Daylily | 3-9 | https://plants.ces.ncsu.edu/plants/hemerocallis/ |
| hosta | Hosta | 3-9 | https://plants.ces.ncsu.edu/plants/hosta/ |
| peony | Peony | 3-8 | https://plants.ces.ncsu.edu/plants/paeonia/ |
| bleeding-heart | Bleeding heart | 3-9 | https://plants.ces.ncsu.edu/plants/lamprocapnos-spectabilis/ |
| siberian-iris | Siberian iris | 3-8 | https://plants.ces.ncsu.edu/plants/iris-sibirica/ |
| bearded-iris | Bearded iris | 3-10 | https://www.missouribotanicalgarden.org/PlantFinder/PlantFinderDetails.aspx?kempercode=f471 |
| yarrow | Yarrow | 3-9 | https://plants.ces.ncsu.edu/plants/achillea-millefolium/ |
| perennial-salvia | Perennial salvia | 4-8 | https://plants.ces.ncsu.edu/plants/salvia-nemorosa/ |
| russian-sage | Russian sage | 4-9 | https://hort.extension.wisc.edu/articles/russian-sage-perovskia-atriplicifolia/ |
| threadleaf-coreopsis | Threadleaf coreopsis | 3-9 | https://plants.ces.ncsu.edu/plants/coreopsis-verticillata/ |
| blanket-flower | Blanket flower | 3-10 | https://www.missouribotanicalgarden.org/PlantFinder/PlantFinderDetails.aspx?kempercode=a579 |
| astilbe | Astilbe | 3-9 | https://plants.ces.ncsu.edu/plants/astilbe-x-arendsii/ |
| coral-bells | Coral bells | 3-8 | https://plants.ces.ncsu.edu/plants/heuchera-sanguinea/ |
| wild-columbine | Wild columbine | 3-8 | https://plants.ces.ncsu.edu/plants/aquilegia-canadensis/ |
| delphinium | Delphinium | 3-7 | https://plants.ces.ncsu.edu/plants/delphinium-elatum/ |
| catmint | Catmint | 3-8 | https://www.missouribotanicalgarden.org/PlantFinder/PlantFinderDetails.aspx?taxonid=250745 |
| hollyhock | Hollyhock | 3-9 | https://plantdatabase.kpu.ca/PlantPrint/alco |
| foxglove | Foxglove | 4-9 | https://plants.ces.ncsu.edu/plants/digitalis-purpurea/ |
| ladys-mantle | Lady's mantle | 3-8 | https://plants.ces.ncsu.edu/plants/alchemilla-mollis/ |
| autumn-joy-sedum | Autumn Joy sedum | 3-9 | https://plants.ces.ncsu.edu/plants/hylotelephium-telephium/ |
| bloody-cranesbill | Bloody cranesbill | 3-9 | https://plants.ces.ncsu.edu/plants/geranium-sanguineum/ |
| lambs-ear | Lamb's ear | 4-9 | https://plants.ces.ncsu.edu/plants/stachys-byzantina/ |
| spike-speedwell | Spike speedwell | 3-8 | https://plants.ces.ncsu.edu/plants/veronica-spicata/ |
| oriental-poppy | Oriental poppy | 3-7 | https://plants.ces.ncsu.edu/plants/papaver-orientale/ |
| clustered-bellflower | Clustered bellflower | 3-8 | https://plants.ces.ncsu.edu/plants/campanula-glomerata/ |
| new-england-aster | New England aster | 4-8 | https://plants.ces.ncsu.edu/plants/symphyotrichum-novae-angliae/ |
| joe-pye-weed | Joe-Pye weed | 3-8 | https://plants.ces.ncsu.edu/plants/eutrochium-maculatum/ |
| swamp-milkweed | Swamp milkweed | 3-9 | https://plants.ces.ncsu.edu/plants/asclepias-incarnata/ |
| butterfly-weed | Butterfly weed | 3-9 | https://plants.ces.ncsu.edu/plants/asclepias-tuberosa/ |
| blazing-star | Blazing star | 3-8 | https://plants.ces.ncsu.edu/plants/liatris-spicata/ |
| lenten-rose | Lenten rose | 4-9 | https://plants.ces.ncsu.edu/plants/helleborus-x-hybridus/ |
| bergenia | Bergenia | 3-8 | https://plants.ces.ncsu.edu/plants/bergenia-cordifolia/ |
| siberian-bugloss | Siberian bugloss | 3-8 | https://plants.ces.ncsu.edu/plants/brunnera-macrophylla/ |
| lungwort | Lungwort | 3-8 | https://plants.ces.ncsu.edu/plants/pulmonaria-saccharata/ |
| foxglove-beardtongue | Foxglove beardtongue | 3-8 | https://plants.ces.ncsu.edu/plants/penstemon-digitalis/ |
| blue-false-indigo | Blue false indigo | 3-9 | https://plants.ces.ncsu.edu/plants/baptisia-australis/ |
| japanese-anemone | Japanese anemone | 4-8 | https://plants.ces.ncsu.edu/plants/anemone-x-hybrida/ |
| perennial-candytuft | Perennial candytuft | 3-8 | https://plants.ces.ncsu.edu/plants/iberis-sempervirens/ |
| goatsbeard | Goatsbeard | 3-7 | https://plants.ces.ncsu.edu/plants/aruncus-dioicus/ |
| lilac | Lilac | 3-7 | https://plants.ces.ncsu.edu/plants/syringa-vulgaris/ |
| panicle-hydrangea | Panicle hydrangea | 3-8 | https://plants.ces.ncsu.edu/plants/hydrangea-paniculata/ |
| smooth-hydrangea | Smooth hydrangea | 3-9 | https://plants.ces.ncsu.edu/plants/hydrangea-arborescens/ |
| virginia-rose | Virginia rose | 3-8 | https://plants.ces.ncsu.edu/plants/rosa-virginiana/ |
| weigela | Weigela | 4-8 | https://plants.ces.ncsu.edu/plants/weigela-florida/ |
| bridal-wreath-spirea | Bridal wreath spirea | 3-8 | https://plants.ces.ncsu.edu/plants/spiraea-x-vanhouttei/ |
| ninebark | Ninebark | 2-8 | https://plants.ces.ncsu.edu/plants/physocarpus-opulifolius/ |
| shrubby-cinquefoil | Shrubby cinquefoil | 2-7 | https://plants.ces.ncsu.edu/plants/dasiphora-fruticosa/ |
| clematis | Clematis | 3-9 | https://plants.ces.ncsu.edu/plants/clematis/ |
| mock-orange | Mock orange | 4-8 | https://plants.ces.ncsu.edu/plants/philadelphus-coronarius/ |
| highbush-cranberry | Highbush cranberry | 2-7 | https://plants.ces.ncsu.edu/plants/viburnum-trilobum/ |
| pjm-rhododendron | PJM rhododendron | 4-8 | https://www.umass.edu/agriculture-food-environment/landscape/publications-resources/plant-identification/pjm-rhododendron-group |
| tulip | Tulip | 3-8 | https://plants.ces.ncsu.edu/plants/tulipa/ |
| daffodil | Daffodil | 4-8 | https://plants.ces.ncsu.edu/plants/narcissus/ |
| crocus | Crocus | 3-8 | https://plants.ces.ncsu.edu/plants/crocus/ |
| hyacinth | Hyacinth | 4-8 | https://plants.ces.ncsu.edu/plants/hyacinthus-orientalis/ |
| allium | Ornamental onion | 4-9 | https://plants.ces.ncsu.edu/plants/allium-hollandicum/ |
| asiatic-lily | Asiatic lily | 4-8 | https://plants.ces.ncsu.edu/plants/lilium-asiatic-hybrids/ |
| snowdrop | Snowdrop | 3-9 | https://plants.ces.ncsu.edu/plants/galanthus-nivalis/ |
| grape-hyacinth | Grape hyacinth | 4-8 | https://plants.ces.ncsu.edu/plants/muscari-armeniacum/ |
| snakes-head-fritillary | Snake's head fritillary | 3-8 | https://plants.ces.ncsu.edu/plants/fritillaria-meleagris/ |
| chives | Chives | 4-8 | https://plants.ces.ncsu.edu/plants/allium-schoenoprasum/ |
| spearmint | Spearmint | 4-9 | https://plants.ces.ncsu.edu/plants/mentha-spicata/ |
| oregano | Oregano | 4-8 | https://plants.ces.ncsu.edu/plants/origanum-vulgare/ |
| sage | Sage | 4-8 | https://plants.ces.ncsu.edu/plants/salvia-officinalis/ |
| strawberry | Strawberry | 4-9 | https://extension.umn.edu/fruit/growing-strawberries-home-garden |
| raspberry | Raspberry | 4-8 | https://plants.ces.ncsu.edu/plants/rubus-idaeus/ |
| highbush-blueberry | Highbush blueberry | 3-8 | https://plants.ces.ncsu.edu/plants/vaccinium-corymbosum/ |
| lowbush-blueberry | Lowbush blueberry | 2-8 | https://plants.ces.ncsu.edu/plants/vaccinium-angustifolium/ |
| rhubarb | Rhubarb | 3-8 | https://plants.ces.ncsu.edu/plants/rheum-rhabarbarum/ |
