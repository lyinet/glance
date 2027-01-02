// The three prompts are the neutral follow-up and the two reply branches.
// The first suggested reply also supplies a local example for the word card.
(function (root) {
  'use strict';
  function turn(word, meaning, prompts, first, second) {
    return { word, meaning, prompts, choices: [first, second].map(([line, ...cues]) => ({ line, cues })) };
  }

  const scenes = [
    {
      id: 'cafe', title: 'roleCafe',
      turns: [
        turn('coffee', 'roleCoffee', ['roleCafeStart'],
          ['roleCoffeeOrder', 'coffee', 'espresso', 'latte'], ['roleTeaOrder', 'tea', 'chai']),
        turn('milk', 'roleMilk', ['roleCafeDrink', 'roleCafeCoffee', 'roleCafeTea'],
          ['roleMilkYes', 'milk', 'oat', 'creamy'], ['roleMilkNo', 'plain', 'black', 'without', 'no']),
        turn('receipt', 'roleReceipt', ['roleCafePay', 'roleCafeOat', 'roleCafePlain'],
          ['roleReceiptYes', 'receipt', 'yes', 'print'], ['roleReceiptNo', 'skip', 'no', 'thanks']),
      ],
      endings: ['roleCafeEnd', 'roleCafePaper', 'roleCafeSkip'],
    },
    {
      id: 'restaurant', title: 'roleRestaurant',
      turns: [
        turn('menu', 'roleMenuWord', ['roleRestaurantStart'],
          ['roleSeeMenu', 'menu', 'look', 'browse'], ['roleSpecial', 'special', 'recommend', 'suggest']),
        turn('vegetarian', 'roleVegetarian', ['roleRestaurantFood', 'roleRestaurantMenu', 'roleRestaurantSpecial'],
          ['roleVegetarianOrder', 'vegetarian', 'pasta', 'mushroom'], ['roleFishOrder', 'fish', 'salmon']),
        turn('bill', 'roleBill', ['roleRestaurantFinish', 'roleRestaurantPasta', 'roleRestaurantFish'],
          ['rolePayNow', 'bill', 'pay', 'check'], ['roleDessert', 'dessert', 'cake']),
      ],
      endings: ['roleRestaurantEnd', 'roleRestaurantPay', 'roleRestaurantCake'],
    },
    {
      id: 'directions', title: 'roleDirections',
      turns: [
        turn('station', 'roleStation', ['roleDirectionsStart'],
          ['roleFindStation', 'station', 'train'], ['roleFindPark', 'park', 'garden']),
        turn('route', 'roleRoute', ['roleDirectionsPath', 'roleDirectionsRail', 'roleDirectionsPark'],
          ['roleWalk', 'walk', 'foot'], ['roleBus', 'bus', 'ride']),
        turn('map', 'roleMap', ['roleDirectionsGuide', 'roleDirectionsWalk', 'roleDirectionsBus'],
          ['roleShowMap', 'map', 'draw', 'mark'], ['roleRepeat', 'repeat', 'again']),
      ],
      endings: ['roleDirectionsEnd', 'roleDirectionsMap', 'roleDirectionsRepeat'],
    },
    {
      id: 'clinic', title: 'roleClinic',
      turns: [
        turn('appointment', 'roleAppointment', ['roleClinicStart'],
          ['roleVisitToday', 'appointment', 'today', 'booked'], ['roleVisitLater', 'tomorrow', 'later', 'schedule']),
        turn('form', 'roleForm', ['roleClinicPaperwork', 'roleClinicToday', 'roleClinicLater'],
          ['rolePaperForm', 'paper', 'print', 'printed'], ['roleTablet', 'tablet', 'screen', 'digital']),
        turn('reception', 'roleReception', ['roleClinicHelp', 'roleClinicPaper', 'roleClinicTablet'],
          ['roleAskDesk', 'reception', 'desk', 'counter'], ['roleAskSeats', 'seats', 'sit', 'waiting']),
      ],
      endings: ['roleClinicEnd', 'roleClinicDesk', 'roleClinicSeats'],
    },
    {
      id: 'hotel', title: 'roleHotel',
      turns: [
        turn('reservation', 'roleReservation', ['roleHotelStart'],
          ['roleBooked', 'reservation', 'reserved', 'booking', 'booked'], ['roleWalkIn', 'available', 'vacancy', 'walk-in', 'no']),
        turn('balcony', 'roleBalcony', ['roleHotelRoom', 'roleHotelBooked', 'roleHotelWalkIn'],
          ['roleBalconyYes', 'balcony', 'view', 'outside'], ['roleQuiet', 'quiet', 'courtyard', 'inside']),
        turn('breakfast', 'roleBreakfast', ['roleHotelMeal', 'roleHotelView', 'roleHotelQuiet'],
          ['roleBreakfastYes', 'breakfast', 'include', 'yes'], ['roleBreakfastNo', 'skip', 'no', 'outside']),
      ],
      endings: ['roleHotelEnd', 'roleHotelIncluded', 'roleHotelKey'],
    },
    {
      id: 'project', title: 'roleProject',
      turns: [
        turn('deadline', 'roleDeadline', ['roleProjectStart'],
          ['roleFriday', 'friday', 'ready', 'yes'], ['roleMonday', 'monday', 'later', 'extend', 'delay']),
        turn('draft', 'roleDraft', ['roleProjectShare', 'roleProjectFriday', 'roleProjectMonday'],
          ['roleDraftEmail', 'email', 'mail', 'inbox'], ['roleDraftChat', 'chat', 'channel', 'post']),
        turn('feedback', 'roleFeedback', ['roleProjectReview', 'roleProjectInbox', 'roleProjectChat'],
          ['roleFeedbackCall', 'call', 'meeting', 'talk'], ['roleFeedbackNotes', 'notes', 'comments', 'write']),
      ],
      endings: ['roleProjectEnd', 'roleProjectCall', 'roleProjectNotes'],
    },
    {
      id: 'support', title: 'roleSupport',
      turns: [
        turn('shipment', 'roleShipment', ['roleSupportStart'],
          ['roleDamaged', 'damaged', 'broken', 'cracked'], ['roleMissing', 'missing', 'lost', 'never']),
        turn('replacement', 'roleReplacement', ['roleSupportHelp', 'roleSupportDamage', 'roleSupportLoss'],
          ['roleReplace', 'replacement', 'replace', 'another'], ['roleRefund', 'refund', 'money', 'credit']),
        turn('confirm', 'roleConfirm', ['roleSupportDetails', 'roleSupportNew', 'roleSupportCredit'],
          ['roleConfirmEmail', 'email', 'mail'], ['roleConfirmPhone', 'phone', 'call', 'text']),
      ],
      endings: ['roleSupportEnd', 'roleSupportEmail', 'roleSupportPhone'],
    },
  ];

  if (typeof module !== 'undefined' && module.exports) module.exports = scenes;
  else root.GlanceRoleScenes = scenes;
})(globalThis);
